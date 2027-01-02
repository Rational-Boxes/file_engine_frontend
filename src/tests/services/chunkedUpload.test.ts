// Copyright (C) 2027 James Hickman
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

// The chunked uploader (file_engine_core PROPOSAL_chunked_uploads.md §6):
// the part scheduler, retries, progress, resume and cancel.

import { describe, it, expect, beforeEach, vi } from 'vitest'

const { get, put, post, del } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
}))
vi.mock('@/services/apiClient', () => ({
  default: { get, put, post, delete: del },
  ROOT_UID: '0',
  errorMessage: (e: unknown) => String(e),
}))

import { chunkedUpload, UploadCancelled, resumeKeyFor } from '@/services/chunkedUpload'

const PART = 10
const USER = 'ann@example.com'

function fileOf(size: number, name = 'big.bin', lastModified = 1700000000000): File {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i++) bytes[i] = i % 251
  return new File([bytes], name, { lastModified })
}

function session(size: number, id = 'u1', extra: Record<string, unknown> = {}) {
  const parts = Math.max(1, Math.ceil(size / PART))
  return { upload_id: id, file_uid: 'f1', part_size: PART, parts, size, state: 'open', received: [], ...extra }
}

const httpError = (status: number, data: unknown = {}) => ({ isAxiosError: true, response: { status, data } })
const networkError = () => ({ isAxiosError: true, message: 'Network Error' })

const fast = { retryBaseMs: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  put.mockResolvedValue({ headers: {} })
  del.mockResolvedValue({})
})

describe('chunkedUpload — transfer', () => {
  it('creates a session, PUTs each part slice at its index, completes', async () => {
    const f = fileOf(25)
    post.mockResolvedValueOnce({ data: session(25) })
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1', created: true } })

    const r = await chunkedUpload.upload('parent-1', f, { user: USER, ...fast })

    expect(post).toHaveBeenNthCalledWith(1, '/v1/uploads', {
      parent: 'parent-1', name: 'big.bin', size: 25, replace: true,
    })
    const paths = put.mock.calls.map((c) => c[0]).sort()
    expect(paths).toEqual(['/v1/uploads/u1/parts/0', '/v1/uploads/u1/parts/1', '/v1/uploads/u1/parts/2'])
    const sizes = Object.fromEntries(put.mock.calls.map((c) => [c[0], (c[1] as Blob).size]))
    expect(sizes['/v1/uploads/u1/parts/0']).toBe(10)
    expect(sizes['/v1/uploads/u1/parts/2']).toBe(5)   // the remainder
    expect(post).toHaveBeenNthCalledWith(2, '/v1/uploads/u1/complete', { replace: true })
    expect(r).toEqual({ uid: 'f1', version: 'v1' })
  })

  it('an empty file is one empty part', async () => {
    post.mockResolvedValueOnce({ data: session(0) })
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1' } })
    await chunkedUpload.upload('p', fileOf(0), { user: USER, ...fast })
    expect(put).toHaveBeenCalledTimes(1)
    expect((put.mock.calls[0][1] as Blob).size).toBe(0)
  })

  it('keeps at most `concurrency` parts in flight', async () => {
    const f = fileOf(80)   // 8 parts
    post.mockResolvedValueOnce({ data: session(80) })
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1' } })
    let inFlight = 0
    let peak = 0
    put.mockImplementation(async () => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return { headers: {} }
    })
    await chunkedUpload.upload('p', f, { user: USER, concurrency: 3, ...fast })
    expect(put).toHaveBeenCalledTimes(8)
    expect(peak).toBe(3)
  })

  it('reports progress as the sum of bytes sent over all parts, ending at the size', async () => {
    const f = fileOf(25)
    post.mockResolvedValueOnce({ data: session(25) })
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1' } })
    put.mockImplementation(async (_path: string, blob: Blob, cfg: { onUploadProgress?: (e: { loaded: number }) => void }) => {
      cfg.onUploadProgress?.({ loaded: Math.floor(blob.size / 2) })
      cfg.onUploadProgress?.({ loaded: blob.size })
      return { headers: {} }
    })
    const seen: number[] = []
    await chunkedUpload.upload('p', f, { user: USER, onProgress: (sent, total) => { expect(total).toBe(25); seen.push(sent) }, ...fast })
    expect(seen.at(-1)).toBe(25)
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1])
  })
})

describe('chunkedUpload — retries', () => {
  it('retries a part on network errors, 5xx and 429, then succeeds', async () => {
    post.mockResolvedValueOnce({ data: session(10) })
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1' } })
    put.mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(httpError(503))
      .mockRejectedValueOnce(httpError(429))
      .mockResolvedValueOnce({ headers: {} })
    await chunkedUpload.upload('p', fileOf(10), { user: USER, ...fast })
    expect(put).toHaveBeenCalledTimes(4)
  })

  it('gives up after maxRetries, keeping the session for a later resume', async () => {
    post.mockResolvedValueOnce({ data: session(10) })
    put.mockRejectedValue(networkError())
    await expect(chunkedUpload.upload('p', fileOf(10), { user: USER, maxRetries: 2, ...fast })).rejects.toBeTruthy()
    expect(put).toHaveBeenCalledTimes(3)
    expect(del).not.toHaveBeenCalled()
    expect(chunkedUpload.listInterrupted(USER).map((r) => r.uploadId)).toEqual(['u1'])
  })

  it('does not retry a 400: it fails at once', async () => {
    post.mockResolvedValueOnce({ data: session(10) })
    put.mockRejectedValue(httpError(400, { error: 'bad part' }))
    await expect(chunkedUpload.upload('p', fileOf(10), { user: USER, ...fast })).rejects.toBeTruthy()
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('a 403 at commit ends the session and forgets it (it can never commit)', async () => {
    post.mockResolvedValueOnce({ data: session(10) })
    post.mockRejectedValueOnce(httpError(403, { error: 'denied' }))
    await expect(chunkedUpload.upload('p', fileOf(10), { user: USER, ...fast })).rejects.toBeTruthy()
    expect(chunkedUpload.listInterrupted(USER)).toEqual([])
  })

  it('a 409 "missing parts" at commit re-asks the server and sends what it lacks, once', async () => {
    post.mockResolvedValueOnce({ data: session(25) })
    post.mockRejectedValueOnce(httpError(409, { code: 'conflict', error: 'missing parts: 1' }))
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1' } })
    get.mockResolvedValueOnce({ data: session(25, 'u1', { received: [0, 2] }) })
    await chunkedUpload.upload('p', fileOf(25), { user: USER, ...fast })
    const parts = put.mock.calls.map((c) => c[0])
    expect(parts.filter((p: string) => p.endsWith('/parts/1'))).toHaveLength(2)
    expect(post).toHaveBeenCalledTimes(3)
  })
})

describe('chunkedUpload — resume', () => {
  it('records the session under the user as soon as it exists, and clears it on success', async () => {
    const f = fileOf(25)
    post.mockResolvedValueOnce({ data: session(25) })
    let recordedDuringTransfer: unknown[] = []
    put.mockImplementation(async () => {
      recordedDuringTransfer = chunkedUpload.listInterrupted(USER)
      return { headers: {} }
    })
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1' } })
    await chunkedUpload.upload('p', f, { user: USER, ...fast })
    expect(recordedDuringTransfer).toHaveLength(1)
    expect(chunkedUpload.listInterrupted(USER)).toEqual([])
  })

  it('the record is keyed by parent + name + size + lastModified, and hides the user', () => {
    const k1 = resumeKeyFor('p', fileOf(25, 'a.bin', 1))
    expect(k1).toBe(resumeKeyFor('p', fileOf(25, 'a.bin', 1)))
    expect(k1).not.toBe(resumeKeyFor('p', fileOf(26, 'a.bin', 1)))
    expect(k1).not.toBe(resumeKeyFor('p', fileOf(25, 'a.bin', 2)))
    expect(k1).not.toBe(resumeKeyFor('q', fileOf(25, 'a.bin', 1)))
    expect(k1).not.toBe(resumeKeyFor('p', fileOf(25, 'b.bin', 1)))
    chunkedUpload.remember(USER, { uploadId: 'x', parentUid: 'p', name: 'a.bin', size: 25, lastModified: 1, createdAt: 0 })
    expect(JSON.stringify({ ...localStorage })).not.toContain(USER)
  })

  it('re-selecting the same file resumes: asks what is missing, sends only that', async () => {
    const f = fileOf(25)
    chunkedUpload.remember(USER, {
      uploadId: 'old', parentUid: 'p', name: f.name, size: f.size, lastModified: f.lastModified, createdAt: 0,
    })
    get.mockResolvedValueOnce({ data: session(25, 'old', { received: [0, 2] }) })
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1' } })
    const sent: number[] = []
    await chunkedUpload.upload('p', f, { user: USER, onProgress: (s) => sent.push(s), ...fast })
    expect(post).toHaveBeenCalledTimes(1)   // complete only: no new session
    expect(put.mock.calls.map((c) => c[0])).toEqual(['/v1/uploads/old/parts/1'])
    expect(sent[0]).toBeGreaterThanOrEqual(15)   // what was already there counts as sent
  })

  it('a session that has expired (404) is forgotten and the upload starts over', async () => {
    const f = fileOf(10)
    chunkedUpload.remember(USER, {
      uploadId: 'gone', parentUid: 'p', name: f.name, size: f.size, lastModified: f.lastModified, createdAt: 0,
    })
    get.mockRejectedValueOnce(httpError(404))
    post.mockResolvedValueOnce({ data: session(10, 'fresh') })
    post.mockResolvedValueOnce({ data: { uid: 'f1', version: 'v1' } })
    await chunkedUpload.upload('p', f, { user: USER, ...fast })
    expect(post).toHaveBeenNthCalledWith(1, '/v1/uploads', expect.anything())
    expect(put.mock.calls[0][0]).toBe('/v1/uploads/fresh/parts/0')
  })

  it('records are per user, and clearUser (sign-out) removes only that user’s', () => {
    const rec = { uploadId: 'a', parentUid: 'p', name: 'x', size: 1, lastModified: 1, createdAt: 0 }
    chunkedUpload.remember(USER, rec)
    chunkedUpload.remember('bob@example.com', { ...rec, uploadId: 'b' })
    expect(chunkedUpload.listInterrupted(USER).map((r) => r.uploadId)).toEqual(['a'])
    chunkedUpload.clearUser(USER)
    expect(chunkedUpload.listInterrupted(USER)).toEqual([])
    expect(chunkedUpload.listInterrupted('bob@example.com')).toHaveLength(1)
  })

  it('no user means nothing is remembered (and nothing leaks between people)', async () => {
    post.mockResolvedValueOnce({ data: session(10) })
    put.mockRejectedValue(networkError())
    await expect(chunkedUpload.upload('p', fileOf(10), { user: null, maxRetries: 0, ...fast })).rejects.toBeTruthy()
    expect(localStorage.length).toBe(0)
  })
})

describe('chunkedUpload — cancel', () => {
  it('abort stops the transfer, DELETEs the session, forgets it, and rejects with UploadCancelled', async () => {
    post.mockResolvedValueOnce({ data: session(50) })
    const ac = new AbortController()
    put.mockImplementation((_p: string, _b: Blob, cfg: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        cfg.signal?.addEventListener('abort', () => reject({ isAxiosError: true, code: 'ERR_CANCELED' }))
      }))
    const pending = chunkedUpload.upload('p', fileOf(50), { user: USER, signal: ac.signal, ...fast })
    await new Promise((r) => setTimeout(r, 5))
    ac.abort()
    await expect(pending).rejects.toBeInstanceOf(UploadCancelled)
    expect(del).toHaveBeenCalledWith('/v1/uploads/u1')
    expect(chunkedUpload.listInterrupted(USER)).toEqual([])
    expect(post).toHaveBeenCalledTimes(1)   // never completed
  })
})

describe('chunkedUpload — sign-out', () => {
  it('aborts uploads in flight, discards remembered sessions on the server, forgets them', async () => {
    chunkedUpload.remember(USER, { uploadId: 'parked', parentUid: 'p', name: 'x', size: 1, lastModified: 1, createdAt: 0 })
    post.mockResolvedValueOnce({ data: session(50, 'live') })
    put.mockImplementation((_p: string, _b: Blob, cfg: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        cfg.signal?.addEventListener('abort', () => reject({ isAxiosError: true, code: 'ERR_CANCELED' }))
      }))
    const pending = chunkedUpload.upload('p', fileOf(50), { user: USER, ...fast })
    const settled = pending.catch((e) => e)
    await new Promise((r) => setTimeout(r, 5))
    await chunkedUpload.signOut(USER)
    expect(await settled).toBeInstanceOf(UploadCancelled)
    const deleted = del.mock.calls.map((c) => c[0]).sort()
    expect(deleted).toEqual(['/v1/uploads/live', '/v1/uploads/parked'])
    expect(chunkedUpload.listInterrupted(USER)).toEqual([])
  })

  it('does not wait on an unresponsive server for long', async () => {
    chunkedUpload.remember(USER, { uploadId: 'slow', parentUid: 'p', name: 'x', size: 1, lastModified: 1, createdAt: 0 })
    del.mockImplementation(() => new Promise(() => {}))
    const t0 = Date.now()
    await chunkedUpload.signOut(USER, 50)
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(chunkedUpload.listInterrupted(USER)).toEqual([])
  })

  it('with no user it is a no-op', async () => {
    await chunkedUpload.signOut(null)
    expect(del).not.toHaveBeenCalled()
  })
})
