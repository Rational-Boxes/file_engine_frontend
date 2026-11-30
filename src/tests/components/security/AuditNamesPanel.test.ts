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

// F15: the audit table shows file names, looked up as the viewer.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { get, stat } = vi.hoisted(() => ({ get: vi.fn(), stat: vi.fn() }))
vi.mock('@/services/auditClient', () => ({ default: { get } }))
vi.mock('@/services/fileService', () => ({ fileService: { stat } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ tenant: 'acme', user: 'boss' }) }))

import AuditPanel from '@/components/security/AuditPanel.vue'

const SEEN = '077bf350-c776-44ed-a006-83bf5e60b44d'
const GONE = 'f6fe61e0-8eda-4fde-8265-4646714a7bbd'

beforeEach(() => {
  get.mockReset(); stat.mockReset()
  get.mockImplementation(async () => ({ data: { rows: [
    { seq: 1, ts: '', category: 'access', action: 'read', outcome: 'ok', actor: 'a', actor_roles: [], target_uid: SEEN, target_name: null },
    { seq: 2, ts: '', category: 'access', action: 'read', outcome: 'ok', actor: 'a', actor_roles: [], target_uid: GONE, target_name: null },
  ], page: 0, page_size: 50, count: 2 } }))
  stat.mockImplementation(async (uid: string) => {
    if (uid === SEEN) return { name: 'Drawing.pdf' }
    throw Object.assign(new Error('nope'), { response: { status: 404 } })
  })
})
afterEach(() => { document.body.innerHTML = '' })

describe('audit target names (F15)', () => {
  it('shows the name, with the uid beside it, or says it is no longer available', async () => {
    mount(AuditPanel, { attachTo: document.body })
    await flushPromises()
    await flushPromises()
    const names = Array.from(document.querySelectorAll('.tname')).map((e) => e.textContent?.trim())
    expect(names).toEqual(['Drawing.pdf', '(no longer available)'])
    expect(document.querySelector('.tuid')?.textContent).toBe(SEEN)
    expect(stat).toHaveBeenCalledTimes(2)
  })
})
