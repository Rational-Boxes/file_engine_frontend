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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/services/apiClient', () => ({
  errorMessage: (e: unknown) => String(e),
  default: {},
}))

vi.mock('@/services/uploadService', () => ({
  uploadService: { upload: vi.fn() },
}))

const { listInterrupted, discard } = vi.hoisted(() => ({ listInterrupted: vi.fn(() => []), discard: vi.fn() }))
vi.mock('@/services/chunkedUpload', () => ({
  chunkedUpload: { listInterrupted, discard },
  UploadCancelled: class UploadCancelled extends Error {},
}))

vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ user: 'ann@example.com' }) }))

const { load } = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('@/stores/files', () => ({
  useFileStore: () => ({ load }),
}))

import { useUploadStore } from '@/stores/upload'
import { uploadService } from '@/services/uploadService'

describe('upload store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('uploads each file, marks completed, and refreshes the listing', async () => {
    ;(uploadService.upload as any).mockResolvedValue('uid')
    const store = useUploadStore()
    const f = new File(['x'], 'a.txt')
    await store.uploadFiles('parent', [f])
    expect(uploadService.upload).toHaveBeenCalledWith('parent', f, expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(store.queue[0].status).toBe('completed')
    expect(store.queue[0].progress).toBe(100)
    expect(load).toHaveBeenCalled()
  })

  it('marks an upload failed on error', async () => {
    ;(uploadService.upload as any).mockRejectedValue(new Error('boom'))
    const store = useUploadStore()
    await store.uploadFiles('parent', [new File(['x'], 'b.txt')])
    expect(store.queue[0].status).toBe('failed')
    expect(store.queue[0].error).toBeTruthy()
  })

  it('reports overall progress across the batch', async () => {
    ;(uploadService.upload as any).mockResolvedValue('uid')
    const store = useUploadStore()
    await store.uploadFiles('parent', [new File(['x'], 'a'), new File(['y'], 'b')])
    expect(store.queue).toHaveLength(2)
    expect(store.overallProgress).toBe(100) // both completed
  })

  it('clearFinished keeps only in-progress items', async () => {
    ;(uploadService.upload as any).mockResolvedValue('uid')
    const store = useUploadStore()
    await store.uploadFiles('parent', [new File(['x'], 'c.txt')])
    store.clearFinished()
    expect(store.queue).toHaveLength(0)
  })

  it('passes the signed-in user, so a large upload can be resumed', async () => {
    ;(uploadService.upload as any).mockResolvedValue('uid')
    const store = useUploadStore()
    await store.uploadFiles('parent', [new File(['x'], 'a')])
    expect((uploadService.upload as any).mock.calls[0][3].user).toBe('ann@example.com')
  })

  it('cancel aborts that upload only and marks it cancelled (not failed)', async () => {
    const { UploadCancelled } = await import('@/services/chunkedUpload')
    const signals: AbortSignal[] = []
    ;(uploadService.upload as any).mockImplementation(
      (_p: string, _f: File, _cb: unknown, o: { signal: AbortSignal }) =>
        new Promise((resolve, reject) => {
          signals.push(o.signal)
          o.signal.addEventListener('abort', () => reject(new UploadCancelled()))
          if (signals.length === 2) resolve('uid')
        }),
    )
    const store = useUploadStore()
    const run = store.uploadFiles('parent', [new File(['x'], 'a'), new File(['y'], 'b')])
    await new Promise((r) => setTimeout(r, 0))
    store.cancel(store.queue[0].id)
    await run
    expect(store.queue[0].status).toBe('cancelled')
    expect(store.queue[0].error).toBeUndefined()
    expect(store.queue[1].status).toBe('completed')
    expect(signals[1].aborted).toBe(false)
  })

  it('lists interrupted uploads for this user, and discarding one removes it', async () => {
    const rec = { uploadId: 'u9', parentUid: 'p', name: 'big.iso', size: 9, lastModified: 1, createdAt: 0 }
    listInterrupted.mockReturnValue([rec] as never)
    const store = useUploadStore()
    store.loadInterrupted()
    expect(listInterrupted).toHaveBeenCalledWith('ann@example.com')
    expect(store.interrupted.map((r) => r.uploadId)).toEqual(['u9'])
    listInterrupted.mockReturnValue([])
    await store.discardInterrupted('u9')
    expect(discard).toHaveBeenCalledWith('ann@example.com', 'u9')
    expect(store.interrupted).toEqual([])
  })
})
