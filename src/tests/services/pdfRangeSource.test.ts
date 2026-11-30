// Copyright (C) 2026 James Hickman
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

// The PDF viewer reads large documents by byte ranges, but only where the core
// reads a range cheaply (X-Range-Method: seek). On older storage (scan) every
// range is a whole-file read, so the one download already under way is kept.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { objectUrl, revoke, apiGet } = vi.hoisted(() => ({
  objectUrl: vi.fn(async () => 'blob:fallback'),
  revoke: vi.fn(),
  apiGet: vi.fn(),
}))
vi.mock('@/services/renditions', () => ({ renditionObjectUrl: objectUrl, revokeRenditionUrl: revoke }))
vi.mock('@/services/apiClient', () => ({ default: { get: apiGet }, API_BASE: '/api' }))
vi.mock('@/utils/tokenStorage', () => ({
  tokenStorage: { getAccessToken: () => 'tok', getActiveTenant: () => 'acme' },
}))

import {
  INITIAL_BYTES, MAX_IN_FLIGHT, RANGE_CHUNK, STREAM_MIN_BYTES,
  createRangeTransport, isRangeSource, openPdfSource, rangeSourceUid, releasePdfSource,
  type RangeTransportCtor,
} from '@/services/pdfRangeSource'

const MiB = 1024 * 1024

/** A fetch() Response whose body arrives in `pieces`, recording how much was read. */
function response(status: number, headers: Record<string, string>, total: number, piece = 256 * 1024) {
  const state = { read: 0, cancelled: false }
  let left = total
  const body = {
    getReader: () => ({
      read: async () => {
        if (state.cancelled || left <= 0) return { done: true, value: undefined }
        const n = Math.min(piece, left)
        left -= n
        state.read += n
        return { done: false, value: new Uint8Array(n).fill(7) }
      },
      cancel: async () => { state.cancelled = true },
    }),
    cancel: async () => { state.cancelled = true },
  }
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]))
  return { res: { status, body, headers: { get: (k: string) => h.get(k.toLowerCase()) ?? null } }, state }
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  objectUrl.mockClear(); revoke.mockClear(); apiGet.mockReset()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:whole') }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('openPdfSource', () => {
  it('a large file on seek storage is read by ranges after the first chunk', async () => {
    const { res, state } = response(200, {
      'Content-Length': String(40 * MiB), 'X-Range-Method': 'seek', 'Accept-Ranges': 'bytes' }, 40 * MiB)
    fetchMock.mockResolvedValue(res)
    const src = await openPdfSource('u1')
    expect(isRangeSource(src)).toBe(true)
    expect(rangeSourceUid(src)).toBe('u1')
    expect(state.cancelled).toBe(true)
    expect(state.read).toBeLessThan(INITIAL_BYTES * 2)   // nowhere near the 40 MiB
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/files/u1/content')
    expect(init.headers).toEqual({ Authorization: 'Bearer tok', 'X-Tenant': 'acme' })
    releasePdfSource(src)
    expect(rangeSourceUid(src)).toBe('')
  })

  it('scan storage keeps the one download already under way (never read twice)', async () => {
    const { res, state } = response(200, {
      'Content-Length': String(8 * MiB), 'X-Range-Method': 'scan', 'Accept-Ranges': 'bytes' }, 8 * MiB)
    fetchMock.mockResolvedValue(res)
    expect(await openPdfSource('u1')).toBe('blob:whole')
    expect(state.read).toBe(8 * MiB)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(objectUrl).not.toHaveBeenCalled()
  })

  it('a small file, or no header from an older bridge, is read whole', async () => {
    let r = response(200, { 'Content-Length': String(STREAM_MIN_BYTES - 1), 'X-Range-Method': 'seek',
      'Accept-Ranges': 'bytes' }, STREAM_MIN_BYTES - 1)
    fetchMock.mockResolvedValueOnce(r.res)
    expect(await openPdfSource('u1')).toBe('blob:whole')
    r = response(200, { 'Content-Length': String(40 * MiB), 'Accept-Ranges': 'bytes' }, 40 * MiB)
    fetchMock.mockResolvedValueOnce(r.res)
    expect(await openPdfSource('u1')).toBe('blob:whole')
    expect(r.state.read).toBe(40 * MiB)
  })

  it('anything but a 200 goes through the app client (401 handling, 2FA bounce)', async () => {
    fetchMock.mockResolvedValue(response(401, {}, 0).res)
    expect(await openPdfSource('u1')).toBe('blob:fallback')
    fetchMock.mockRejectedValue(new Error('offline'))
    expect(await openPdfSource('u2')).toBe('blob:fallback')
    expect(objectUrl).toHaveBeenCalledWith('u2', 'application/pdf')
  })

  it('a body shorter than its length is an error, not a short document', async () => {
    const r = response(200, { 'Content-Length': String(3 * MiB) }, 1 * MiB)
    fetchMock.mockResolvedValue(r.res)
    await expect(openPdfSource('u1')).rejects.toThrow(/did not download completely/)
  })

  it('a blob: source is released by revoking it', () => {
    releasePdfSource('blob:x')
    expect(revoke).toHaveBeenCalledWith('blob:x')
  })
})

// A stand-in for pdfjs's PDFDataRangeTransport.
class FakeBase {
  ranges: { begin: number; chunk: Uint8Array }[] = []
  constructor(public length: number, public initialData: Uint8Array) {}
  onDataRange(begin: number, chunk: Uint8Array) { this.ranges.push({ begin, chunk }) }
  requestDataRange(_b: number, _e: number) {}
  abort() {}
}

async function handleFor(uid: string, length = 40 * MiB) {
  const { res } = response(200, { 'Content-Length': String(length), 'X-Range-Method': 'seek',
    'Accept-Ranges': 'bytes' }, length)
  fetchMock.mockResolvedValue(res)
  return openPdfSource(uid)
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('createRangeTransport', () => {
  it('starts from the bytes already read and fetches each range asked for', async () => {
    const src = await handleFor('u1')
    const seen: [number, number][] = []
    const made = createRangeTransport(FakeBase as unknown as RangeTransportCtor, src, {
      fetchRange: async (uid, b, e) => { seen.push([b, e]); expect(uid).toBe('u1'); return new Uint8Array(e - b) },
    })!
    const t = made.transport as unknown as FakeBase
    expect(made.length).toBe(40 * MiB)
    expect(t.initialData.length).toBeGreaterThanOrEqual(INITIAL_BYTES)
    t.requestDataRange(39 * MiB, 40 * MiB)
    await flush(); await flush()
    expect(seen).toEqual([[39 * MiB, 40 * MiB]])
    expect(t.ranges[0].begin).toBe(39 * MiB)
  })

  it('never has more than MAX_IN_FLIGHT ranges in flight', async () => {
    const src = await handleFor('u1')
    let inFlight = 0, peak = 0
    const made = createRangeTransport(FakeBase as unknown as RangeTransportCtor, src, {
      fetchRange: async (_u, b, e) => {
        inFlight++; peak = Math.max(peak, inFlight)
        await new Promise((r) => setTimeout(r, 5))
        inFlight--
        return new Uint8Array(e - b)
      },
    })!
    for (let i = 0; i < 20; i++) made.transport.requestDataRange(i * RANGE_CHUNK, (i + 1) * RANGE_CHUNK)
    await new Promise((r) => setTimeout(r, 120))
    expect((made.transport as unknown as FakeBase).ranges).toHaveLength(20)
    expect(peak).toBeLessThanOrEqual(MAX_IN_FLIGHT)
  })

  it('retries a failed range once, then reports it', async () => {
    const src = await handleFor('u1')
    let calls = 0
    const onError = vi.fn()
    const made = createRangeTransport(FakeBase as unknown as RangeTransportCtor, src, {
      onError, fetchRange: async () => { calls++; throw new Error('502') },
    })!
    made.transport.requestDataRange(0, 10)
    await new Promise((r) => setTimeout(r, 10))
    expect(calls).toBe(2)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toMatch(/Lost the connection/)
  })

  it('abort stops what is queued and drops late answers', async () => {
    const src = await handleFor('u1')
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const made = createRangeTransport(FakeBase as unknown as RangeTransportCtor, src, {
      fetchRange: async (_u, b, e) => { await gate; return new Uint8Array(e - b) },
    })!
    for (let i = 0; i < 8; i++) made.transport.requestDataRange(i, i + 1)
    made.transport.abort()
    release()
    await new Promise((r) => setTimeout(r, 10))
    expect((made.transport as unknown as FakeBase).ranges).toHaveLength(0)
  })

  it('an unknown or released handle gives no transport', async () => {
    const src = await handleFor('u1')
    releasePdfSource(src)
    expect(createRangeTransport(FakeBase as unknown as RangeTransportCtor, src)).toBeNull()
  })
})

describe('the client range fetch checks what came back', () => {
  it('a 206 for exactly the asked window is accepted; anything else is an error', async () => {
    const src = await handleFor('u1')
    const onError = vi.fn()
    const made = createRangeTransport(FakeBase as unknown as RangeTransportCtor, src, { onError })!
    apiGet.mockResolvedValueOnce({ status: 206, headers: { 'content-range': 'bytes 100-199/1000' },
      data: new ArrayBuffer(100) })
    made.transport.requestDataRange(100, 200)
    await flush(); await flush()
    expect((made.transport as unknown as FakeBase).ranges).toHaveLength(1)
    expect(apiGet.mock.calls[0][1].headers).toEqual({ Range: 'bytes=100-199' })
    // A 200 (whole file) where a range was asked is refused, both attempts.
    apiGet.mockResolvedValue({ status: 200, headers: {}, data: new ArrayBuffer(1000) })
    made.transport.requestDataRange(300, 400)
    await new Promise((r) => setTimeout(r, 10))
    expect(onError).toHaveBeenCalledTimes(1)
  })
})
