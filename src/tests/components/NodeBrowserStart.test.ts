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

// NodeBrowser opening at a remembered folder (the chat's last report folder).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const { listDirectory } = vi.hoisted(() => ({ listDirectory: vi.fn() }))
vi.mock('@/services/fileService', () => ({ fileService: { listDirectory, makeDirectory: vi.fn() } }))

import NodeBrowser from '@/components/NodeBrowser.vue'
import { ROOT_UID } from '@/services/apiClient'

const dir = (uid: string, name: string) => ({ uid, name, isDirectory: true, deleted: false })
const trail = [{ uid: 'p', name: 'Projects' }, { uid: 't', name: 'Tower' }]

describe('NodeBrowser — starting folder', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listDirectory.mockImplementation(async (uid: string) =>
      uid === ROOT_UID ? [dir('p', 'Projects')] : uid === 'p' ? [dir('t', 'Tower')] : [dir('r', 'Reports')])
  })

  it('opens at Home by default', async () => {
    const w = mount(NodeBrowser)
    await flushPromises()
    expect(listDirectory).toHaveBeenCalledWith(ROOT_UID)
    expect(w.emitted('navigate')!.at(-1)![0]).toMatchObject({ uid: ROOT_UID, path: '/', trail: [] })
  })

  it('opens at the given folder, with its breadcrumb', async () => {
    const w = mount(NodeBrowser, { props: { startTrail: trail } })
    await flushPromises()
    expect(listDirectory).toHaveBeenCalledWith('t')
    expect(listDirectory).not.toHaveBeenCalledWith(ROOT_UID)
    expect(w.emitted('navigate')!.at(-1)![0]).toMatchObject({ uid: 't', path: '/Projects/Tower', trail })
    expect(w.findAll('.fb-crumb').map((c) => c.text())).toEqual(['Home', 'Projects', 'Tower'])
  })

  it('falls back to Home when the folder can no longer be listed', async () => {
    listDirectory.mockImplementation(async (uid: string) => {
      if (uid === 't') throw new Error('gone')
      return [dir('p', 'Projects')]
    })
    const w = mount(NodeBrowser, { props: { startTrail: trail } })
    await flushPromises()
    expect(w.emitted('navigate')!.at(-1)![0]).toMatchObject({ uid: ROOT_UID, path: '/', trail: [] })
    expect(w.findAll('.fb-crumb').map((c) => c.text())).toEqual(['Home'])
  })

  it('reports the trail as the user navigates', async () => {
    const w = mount(NodeBrowser)
    await flushPromises()
    await w.find('.fb-folder').trigger('click')
    await flushPromises()
    expect(w.emitted('navigate')!.at(-1)![0]).toMatchObject({ uid: 'p', trail: [{ uid: 'p', name: 'Projects' }] })
  })
})
