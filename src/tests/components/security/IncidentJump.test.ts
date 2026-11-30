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

// F16: clicking an incident grouped by source address searched the log for an
// ACTOR named like the address, and found nothing. The click now carries the
// rule's grouping field and value, and the rule's time window.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { incidentAuditFilter, isoToLocalInput } from '@/components/security/securityRules'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/services/auditClient', () => ({ default: { get } }))
vi.mock('@/services/fileService', () => ({ fileService: { stat: vi.fn() } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ tenant: 'acme', user: 'boss' }) }))

import AuditPanel from '@/components/security/AuditPanel.vue'

const inc = (over: Record<string, unknown> = {}) => ({
  id: 1, ts: '2026-11-29T10:05:00Z', tenant: 'acme', rule_id: 'r', group_by: 'actor',
  group_key: 'mallory@x', actor: 'mallory@x', severity: 'warn', response: 'flag', match_count: 5,
  window_s: 300, action_taken: 'flagged', dry_run: false, description: null, status: 'open', ...over,
})

// Zone-independent: the inputs are in the browser's zone, whatever it is.
const local = (iso: string) => {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

describe('incidentAuditFilter', () => {
  it('an actor incident filters by that actor', () => {
    expect(incidentAuditFilter(inc() as never)).toMatchObject({ actor: 'mallory@x' })
  })

  it('a source-address incident filters by the address, not by an actor', () => {
    const f = incidentAuditFilter(inc({ group_by: 'source_addr', group_key: '203.0.113.9', actor: null }) as never)
    expect(f.source_addr).toBe('203.0.113.9')
    expect(f.actor).toBeUndefined()
  })

  it('covers the rule\'s window, ending when the incident fired', () => {
    const f = incidentAuditFilter(inc() as never)
    expect(f.from).toBe(local('2026-11-29T10:00:00Z'))
    expect(f.to).toBe(local('2026-11-29T10:05:00Z'))
  })

  it('a tenant-wide incident filters by time only', () => {
    const f = incidentAuditFilter(inc({ group_by: 'tenant', group_key: 'acme', actor: null }) as never)
    expect(f.actor).toBeUndefined()
    expect(f.source_addr).toBeUndefined()
    expect(f.from).toBeTruthy()
  })

  it('formats an ISO instant for a datetime-local input', () => {
    expect(isoToLocalInput('2026-11-29T10:05:31Z')).toBe(local('2026-11-29T10:05:31Z'))
    expect(isoToLocalInput('2026-11-29T10:05:31Z')).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/)
    expect(isoToLocalInput('not a date')).toBe('')
  })
})

describe('AuditPanel opened from an incident', () => {
  beforeEach(() => {
    get.mockReset()
    get.mockImplementation(async (path: string) => path === '/v1/audit/verify'
      ? { data: { ok: true, checked: 0, first_broken_seq: null, reason: null } }
      : { data: { rows: [], page: 0, page_size: 50, count: 0 } })
  })
  afterEach(() => { document.body.innerHTML = '' })

  it('searches by source address within the window', async () => {
    mount(AuditPanel, {
      attachTo: document.body,
      props: { initialFilter: { source_addr: '203.0.113.9', from: '2026-11-29T10:00', to: '2026-11-29T10:05' } },
    })
    await flushPromises()
    const params = get.mock.calls.find((c) => c[0] === '/v1/audit/query')![1].params
    expect(params.source_addr).toBe('203.0.113.9')
    expect(params.actor).toBeUndefined()
    expect(params.from).toBe(new Date('2026-11-29T10:00').toISOString())
    const to = new Date('2026-11-29T10:05'); to.setSeconds(59, 999)
    expect(params.to).toBe(to.toISOString())
  })

  it('still takes a bare actor (initialActor)', async () => {
    mount(AuditPanel, { attachTo: document.body, props: { initialActor: 'bob' } })
    await flushPromises()
    const params = get.mock.calls.find((c) => c[0] === '/v1/audit/query')![1].params
    expect(params.actor).toBe('bob')
  })
})
