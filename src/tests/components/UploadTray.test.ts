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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/services/apiClient', () => ({ errorMessage: (e: unknown) => String(e), default: {} }))
vi.mock('@/services/uploadService', () => ({ uploadService: { upload: vi.fn() } }))
const { listInterrupted, discard } = vi.hoisted(() => ({ listInterrupted: vi.fn(() => []), discard: vi.fn() }))
vi.mock('@/services/chunkedUpload', () => ({
  chunkedUpload: { listInterrupted, discard },
  UploadCancelled: class extends Error {},
}))
vi.mock('@/stores/files', () => ({ useFileStore: () => ({ load: vi.fn() }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ user: 'ann@example.com' }) }))

import UploadTray from '@/components/UploadTray.vue'
import { useUploadStore } from '@/stores/upload'

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  listInterrupted.mockReturnValue([])
})

describe('UploadTray', () => {
  it('an upload in progress has a Cancel button that cancels that upload', async () => {
    const store = useUploadStore()
    store.queue.push({ id: 'a', name: 'big.iso', status: 'uploading', progress: 10 })
    const cancel = vi.spyOn(store, 'cancel').mockImplementation(() => {})
    const w = mount(UploadTray)
    await w.get('[data-test="cancel-upload"]').trigger('click')
    expect(cancel).toHaveBeenCalledWith('a')
  })

  it('a cancelled upload reads as cancelled, with no error and no Cancel button', () => {
    const store = useUploadStore()
    store.queue.push({ id: 'a', name: 'big.iso', status: 'cancelled', progress: 40 })
    const w = mount(UploadTray)
    expect(w.text()).toContain('Cancelled')
    expect(w.find('[data-test="cancel-upload"]').exists()).toBe(false)
  })

  it('lists interrupted uploads with how to resume, and Discard removes one', async () => {
    listInterrupted.mockReturnValue([
      { uploadId: 'u9', parentUid: 'p', name: 'survey.las', size: 3 * 1024 ** 3, lastModified: 1, createdAt: 0 },
    ] as never)
    const w = mount(UploadTray)
    await w.vm.$nextTick()
    expect(w.text()).toContain('survey.las')
    expect(w.text()).toMatch(/select the same file/i)
    listInterrupted.mockReturnValue([])
    await w.get('[data-test="discard-interrupted"]').trigger('click')
    expect(discard).toHaveBeenCalledWith('ann@example.com', 'u9')
  })

  it('shows nothing when there is nothing to show', () => {
    const w = mount(UploadTray)
    expect(w.find('.tray').exists()).toBe(false)
  })
})
