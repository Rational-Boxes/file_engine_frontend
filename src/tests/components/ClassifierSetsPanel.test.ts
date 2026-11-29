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

// Classifier set editor — saving (PLAN_security_and_function_gaps.md F1).
// Pinned:
//   - Save sends the revision the editor loaded; the set keeps its id;
//   - on success it says "Saved ✓" and adopts the returned revision, so the next
//     Save sends that one (no "set id changed" notice any more);
//   - a 409 revision_conflict says someone else saved the set and keeps the
//     user's edits in the editor.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const { svc } = vi.hoisted(() => ({
  svc: {
    listClassifierSets: vi.fn(), getClassifierSet: vi.fn(), createClassifierSet: vi.fn(),
    updateClassifierSet: vi.fn(), deleteClassifierSet: vi.fn(), importClassifierYaml: vi.fn(),
    exportClassifierYaml: vi.fn(), testClassifierSet: vi.fn(),
  },
}))
vi.mock('@/services/folderActionsService', async (orig) => ({
  ...(await orig<typeof import('@/services/folderActionsService')>()),
  folderActionsService: svc,
}))
vi.mock('@/components/NodeBrowser.vue', () => ({ default: { template: '<div class="nb" />' } }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ hasAccessLevel: (l: string) => l === 'admin' }),
}))

const SET = {
  id: 'set-1', name: 'Invoices', managed_by: null, revision: 3,
  classifiers: [{ id: 'c1', name: 'Invoice', terms: [{ term: 'invoice', distance: 0, weight: 1 }] }],
}

function conflict(current: number) {
  return Object.assign(new Error('Request failed with status code 409'), {
    isAxiosError: true,
    response: { status: 409, data: { detail: { code: 'revision_conflict', current_revision: current } } },
  })
}

async function openSet(): Promise<VueWrapper> {
  const { default: Panel } = await import('@/components/system/ClassifierSetsPanel.vue')
  const w = mount(Panel)
  await flushPromises()
  await w.find('.cset-name').trigger('click')
  await flushPromises()
  return w
}

function saveButton(w: VueWrapper) {
  return w.findAll('button').find((b) => b.text().includes('Save'))!
}

beforeEach(() => {
  setActivePinia(createPinia())
  Object.values(svc).forEach((f) => f.mockReset())
  svc.listClassifierSets.mockResolvedValue([{ id: 'set-1', name: 'Invoices', revision: 3 }])
  svc.getClassifierSet.mockResolvedValue(structuredClone(SET))
})

describe('ClassifierSetsPanel save', () => {
  it('sends the loaded revision and keeps the id', async () => {
    svc.updateClassifierSet.mockResolvedValue({ ...structuredClone(SET), revision: 4 })
    const w = await openSet()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(svc.updateClassifierSet).toHaveBeenCalledTimes(1)
    const [id, body] = svc.updateClassifierSet.mock.calls[0]
    expect(id).toBe('set-1')
    expect(body.revision).toBe(3)
    expect(body.name).toBe('Invoices')
  })

  it('says Saved ✓ and adopts the returned revision for the next save', async () => {
    svc.updateClassifierSet
      .mockResolvedValueOnce({ ...structuredClone(SET), revision: 4 })
      .mockResolvedValueOnce({ ...structuredClone(SET), revision: 5 })
    const w = await openSet()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Saved ✓')
    expect(w.text()).not.toContain('set id changed')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(svc.updateClassifierSet.mock.calls[1][1].revision).toBe(4)
  })

  it('on a revision conflict explains and keeps the edits', async () => {
    svc.updateClassifierSet.mockRejectedValue(conflict(7))
    const w = await openSet()
    const nameInput = w.find('input[placeholder="Set name"]')
    await nameInput.setValue('Invoices (edited)')
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.text()).toContain(
      'Someone else saved this set since you opened it. Reload to see their changes.')
    expect(w.text()).not.toContain('Saved ✓')
    expect((w.find('input[placeholder="Set name"]').element as HTMLInputElement).value)
      .toBe('Invoices (edited)')
  })

  it('other save failures still show the server message', async () => {
    svc.updateClassifierSet.mockRejectedValue(Object.assign(new Error('boom'), {
      isAxiosError: true, response: { status: 500, data: { error: 'database down' } },
    }))
    const w = await openSet()
    await saveButton(w).trigger('click')
    await flushPromises()
    expect(w.text()).toContain('database down')
    expect(w.text()).not.toContain('Someone else saved this set')
  })
})
