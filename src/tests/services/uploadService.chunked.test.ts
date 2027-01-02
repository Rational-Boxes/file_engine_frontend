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

// Which path a file takes: single PUT or chunked (PROPOSAL_chunked_uploads.md §6).

import { describe, it, expect, beforeEach, vi } from 'vitest'

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }))
vi.mock('@/services/apiClient', () => ({ default: { get, put }, ROOT_UID: '0', errorMessage: (e: unknown) => String(e) }))
const { findChildByName, touch } = vi.hoisted(() => ({ findChildByName: vi.fn(), touch: vi.fn() }))
vi.mock('@/services/fileService', () => ({ fileService: { findChildByName, touch } }))
const { chunked } = vi.hoisted(() => ({ chunked: vi.fn() }))
vi.mock('@/services/chunkedUpload', () => ({
  chunkedUpload: { upload: chunked },
  CHUNK_THRESHOLD: 64 * 1024 * 1024,
}))

import { uploadService, SINGLE_PUT_LIMIT } from '@/services/uploadService'

// A File whose size is reported without allocating it.
function sized(size: number, name = 'f.bin'): File {
  const f = new File(['x'], name)
  Object.defineProperty(f, 'size', { value: size })
  return f
}

beforeEach(() => {
  vi.clearAllMocks()
  uploadService.resetCapabilities()
  put.mockResolvedValue({})
  findChildByName.mockResolvedValue(null)
  touch.mockResolvedValue('new-uid')
  chunked.mockResolvedValue({ uid: 'chunked-uid', version: 'v' })
})

describe('uploadService — path selection', () => {
  it('a small file keeps the single PUT, without asking about capabilities', async () => {
    await uploadService.upload('p', sized(1024))
    expect(put).toHaveBeenCalledWith('/v1/files/new-uid/content', expect.anything(), expect.anything())
    expect(chunked).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()
  })

  it('a large file goes chunked when the server offers it (no touch: the file is created at commit)', async () => {
    get.mockResolvedValue({ data: { uploads: { chunked: true } } })
    const uid = await uploadService.upload('p', sized(64 * 1024 * 1024), undefined, { user: 'ann' })
    expect(get).toHaveBeenCalledWith('/v1/capabilities')
    expect(chunked).toHaveBeenCalled()
    expect(touch).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
    expect(uid).toBe('chunked-uid')
  })

  it('progress from the chunked path is reported as a percentage', async () => {
    get.mockResolvedValue({ data: { uploads: { chunked: true } } })
    chunked.mockImplementation(async (_p: string, _f: File, o: { onProgress: (s: number, t: number) => void }) => {
      o.onProgress(50, 200)
      return { uid: 'x', version: 'v' }
    })
    const seen: number[] = []
    await uploadService.upload('p', sized(100 * 1024 * 1024), (pct) => seen.push(pct))
    expect(seen).toContain(25)
  })

  it('an older server without the capability (404) falls back to the single PUT', async () => {
    get.mockRejectedValue({ isAxiosError: true, response: { status: 404 } })
    await uploadService.upload('p', sized(100 * 1024 * 1024))
    expect(chunked).not.toHaveBeenCalled()
    expect(put).toHaveBeenCalled()
  })

  it('over the single-request limit with no chunked path: a clear refusal, before anything is created', async () => {
    get.mockRejectedValue({ isAxiosError: true, response: { status: 404 } })
    await expect(uploadService.upload('p', sized(SINGLE_PUT_LIMIT + 1))).rejects.toThrow(/4 GB/)
    expect(touch).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
  })

  it('the capability is asked once and remembered', async () => {
    get.mockResolvedValue({ data: { uploads: { chunked: true } } })
    await uploadService.upload('p', sized(70 * 1024 * 1024))
    await uploadService.upload('p', sized(70 * 1024 * 1024))
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('a failed capability probe is NOT remembered as "off" (it is asked again next time)', async () => {
    get.mockRejectedValueOnce({ isAxiosError: true, message: 'Network Error' })
    get.mockResolvedValueOnce({ data: { uploads: { chunked: true } } })
    await uploadService.upload('p', sized(70 * 1024 * 1024))
    await uploadService.upload('p', sized(70 * 1024 * 1024))
    expect(get).toHaveBeenCalledTimes(2)
    expect(chunked).toHaveBeenCalledTimes(1)
  })
})
