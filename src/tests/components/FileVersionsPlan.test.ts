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

// "Compare selected" and the AEC (Project plan) fence: a 3D model is compared
// only where the workspace's plan includes it; a document always is.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const { listVersionDetails, load } = vi.hoisted(() => ({
  listVersionDetails: vi.fn(),
  load: vi.fn(),
}))

vi.mock('@/services/fileService', () => ({
  fileService: { listVersionDetails, getVersion: vi.fn(), restoreVersion: vi.fn(), purgeVersions: vi.fn() },
}))
vi.mock('@/services/apiClient', () => ({ errorMessage: (e: unknown) => String(e) }))
vi.mock('@/services/capabilitiesService', () => ({
  capabilitiesService: { load, reset: vi.fn() },
}))

import FileVersions from '@/components/FileVersions.vue'
import { resetCapabilities } from '@/composables/useCapabilities'

const caps = (over: Record<string, boolean> = {}) => {
  const on = (k: string) => ({ available: over[k] !== false })
  return {
    editing: { available: true, reason: '', extensions: [] },
    chat: on('chat'), webSearch: on('webSearch'), search: on('search'),
    media: { available: false }, conversion: { known: false, formats: [] },
    discussion: on('discussion'), sharing: on('sharing'), difference: on('difference'),
    model3dDiff: on('model3dDiff'), folderActions: on('folderActions'), bcf: on('bcf'),
    audit: on('audit'),
  }
}

async function compareBar(name: string, over: Record<string, boolean>) {
  load.mockResolvedValue(caps(over))
  const w = mount(FileVersions, { props: { uid: 'f1', name, current: 'v3' } })
  await flushPromises()
  return w.findAll('button').some((b) => b.text().includes('Compare selected'))
}

describe('FileVersions — comparing on the workspace\'s plan', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    resetCapabilities()
    listVersionDetails.mockResolvedValue(['v1', 'v2', 'v3'].map((version) => ({ version, revised_by: '' })))
  })

  it('offers 3D comparison on the Project plan', async () => {
    expect(await compareBar('tower.ifc', {})).toBe(true)
  })

  it('does not offer 3D comparison outside it', async () => {
    expect(await compareBar('tower.ifc', { model3dDiff: false })).toBe(false)
    expect(await compareBar('part.step', { model3dDiff: false })).toBe(false)
  })

  it('still offers document comparison outside it', async () => {
    expect(await compareBar('drawing.pdf', { model3dDiff: false })).toBe(true)
  })

  it('offers nothing where the difference service is absent', async () => {
    expect(await compareBar('drawing.pdf', { difference: false })).toBe(false)
  })
})
