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

// F5: the hint lists what THIS email accepts, and Send test mails the draft.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const { listTemplates, testTemplate, post } = vi.hoisted(() => ({
  listTemplates: vi.fn(), testTemplate: vi.fn(), post: vi.fn(),
}))

vi.mock('@/services/ldapAdminService', async () => {
  const actual = await vi.importActual<object>('@/services/ldapAdminService')
  return { ...actual, ldapAdminService: { listTemplates, testTemplate } }
})
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ hasAccessLevel: () => true }) }))

import AccountEmailTemplates from '@/components/system/AccountEmailTemplates.vue'

const KINDS = [
  { kind: 'new_user', subject: 'Invite', body: '<p>i</p>', customized: false,
    placeholders: ['display_name', 'email', 'expires', 'invite_link', 'inviter', 'roles', 'tenant'] },
  { kind: '2fa_email_code', subject: 'Code', body: '<p>c</p>', customized: false,
    placeholders: ['code', 'display_name', 'email', 'expires'] },
]

beforeEach(() => {
  setActivePinia(createPinia())
  listTemplates.mockReset(); testTemplate.mockReset(); post.mockReset()
  listTemplates.mockResolvedValue(KINDS)
  testTemplate.mockResolvedValue(undefined)
})

const hint = (w: ReturnType<typeof mount>) => w.find('.placeholders').text()

describe('account email template editor (F5)', () => {
  it('lists the placeholders the selected email accepts', async () => {
    const w = mount(AccountEmailTemplates)
    await flushPromises()
    expect(hint(w)).toContain('{{invite_link}}')
    expect(hint(w)).toContain('{{tenant}}')
  })

  it('switching email switches the list, with no invite placeholders on the code email', async () => {
    const w = mount(AccountEmailTemplates)
    await flushPromises()
    await w.findAll('.subtabs button')[1].trigger('click')
    expect(hint(w)).toContain('{{code}}')
    expect(hint(w)).not.toContain('{{invite_link}}')
    expect(hint(w)).not.toContain('{{tenant}}')
  })

  it('Send test mails the draft on screen, not the saved version', async () => {
    const w = mount(AccountEmailTemplates)
    await flushPromises()
    await w.find('input').setValue('Edited subject')
    const btn = w.findAll('button').find((b) => b.text() === 'Send test to me')!
    await btn.trigger('click')
    await flushPromises()
    expect(testTemplate).toHaveBeenCalledWith('new_user', { subject: 'Edited subject', body: '<p>i</p>' })
  })
})
