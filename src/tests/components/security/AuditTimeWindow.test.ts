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

// S8: the audit search sent the browser's zone-less datetime-local value and
// the database read it as UTC, so results were shifted by the browser's UTC
// offset, and the `to` bound dropped its own last minute.
// S9: the live feed's 5 s polls each wrote an audit_read row. Feed polls now
// carry `feed=1` so the server can coalesce them; searches and exports must
// NOT carry it, or they would lose their full audit.

// A fixed zone with a non-zero offset (EST in November: UTC-5), set before
// anything creates a Date.
const prevTz = vi.hoisted(() => {
  const p = process.env.TZ
  process.env.TZ = 'America/New_York'
  return p
})

import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/services/auditClient', () => ({ default: { get } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ tenant: 'acme', user: 'boss' }) }))

import AuditPanel from '@/components/security/AuditPanel.vue'
import EventsPanel from '@/components/security/EventsPanel.vue'
import { localToIso } from '@/utils/auditTime'

const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null
const $$ = (sel: string) => Array.from(document.querySelectorAll(sel)) as HTMLElement[]
const button = (text: string) =>
  $$('button').find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement

function callsTo(path: string) {
  return get.mock.calls.filter((c) => c[0] === path).map((c) => c[1].params as Record<string, unknown>)
}

beforeEach(() => {
  get.mockReset()
  get.mockImplementation(async (path: string) => {
    if (path === '/v1/audit/verify') return { data: { ok: true, checked: 0, first_broken_seq: null, reason: null } }
    if (path === '/v1/audit/export') return { data: new Blob(['{}']) }
    return { data: { rows: [{ seq: 1, ts: '', category: 'access', action: 'read', outcome: 'ok', actor: 'a', actor_roles: [] }], page: 0, page_size: 50, count: 1 } }
  })
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
})
afterAll(() => {
  if (prevTz === undefined) delete process.env.TZ
  else process.env.TZ = prevTz
})

describe('localToIso', () => {
  it('runs in the fixed test zone', () => {
    expect(new Date('2026-11-29T10:00').getTimezoneOffset()).toBe(300)
  })

  it('converts a local "from" to an ISO instant with its offset applied', () => {
    expect(localToIso('2026-11-29T10:00')).toBe('2026-11-29T15:00:00.000Z')
  })

  it('makes "to" the END of its minute, so the last minute is included', () => {
    expect(localToIso('2026-11-29T10:30', true)).toBe('2026-11-29T15:30:59.999Z')
  })

  it('leaves an empty bound empty, and drops an unparseable one', () => {
    expect(localToIso('')).toBe('')
    expect(localToIso('not a date')).toBe('')
  })
})

describe('AuditPanel time window', () => {
  async function mountWithWindow() {
    mount(AuditPanel, { attachTo: document.body })
    await flushPromises()
    const [from, to] = $$('input[type="datetime-local"]') as HTMLInputElement[]
    from.value = '2026-11-29T10:00'
    from.dispatchEvent(new Event('input'))
    to.value = '2026-11-29T10:30'
    to.dispatchEvent(new Event('input'))
    await flushPromises()
  }

  it('sends the search window as UTC instants, `to` inclusive of its minute', async () => {
    await mountWithWindow()
    get.mockClear()
    button('Search').click()
    await flushPromises()
    const [p] = callsTo('/v1/audit/query')
    expect(p.from).toBe('2026-11-29T15:00:00.000Z')
    expect(p.to).toBe('2026-11-29T15:30:59.999Z')
  })

  it('sends the same window on export', async () => {
    await mountWithWindow()
    button('Search').click()
    await flushPromises()
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    button('Export NDJSON').click()
    await flushPromises()
    const [p] = callsTo('/v1/audit/export')
    expect(p.from).toBe('2026-11-29T15:00:00.000Z')
    expect(p.to).toBe('2026-11-29T15:30:59.999Z')
  })

  it('keeps the inputs showing the local value the admin typed', async () => {
    await mountWithWindow()
    button('Search').click()
    await flushPromises()
    expect(($$('input[type="datetime-local"]')[0] as HTMLInputElement).value).toBe('2026-11-29T10:00')
  })

  it('never flags a search or an export as a feed poll', async () => {
    await mountWithWindow()
    button('Search').click()
    await flushPromises()
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    button('Export NDJSON').click()
    await flushPromises()
    const all = [...callsTo('/v1/audit/query'), ...callsTo('/v1/audit/export')]
    expect(all.length).toBeGreaterThan(1)
    for (const p of all) expect(p).not.toHaveProperty('feed')
  })
})

describe('EventsPanel live feed', () => {
  it('flags every poll with feed=1, the first and the repeats', async () => {
    vi.useFakeTimers()
    const w = mount(EventsPanel, { attachTo: document.body })
    await flushPromises()
    await vi.advanceTimersByTimeAsync(10_000)
    const polls = callsTo('/v1/audit/query')
    expect(polls.length).toBeGreaterThanOrEqual(3)
    for (const p of polls) expect(p.feed).toBe(1)
    w.unmount()
  })

  it('still hides the viewer\'s own audit_read rows', async () => {
    get.mockResolvedValue({ data: { rows: [
      { seq: 2, ts: '', category: 'access', action: 'audit_read', outcome: 'ok', actor: 'boss', actor_roles: [] },
      { seq: 1, ts: '', category: 'access', action: 'read', outcome: 'ok', actor: 'ann', actor_roles: [] },
    ], page: 0, page_size: 30, count: 2 } })
    const w = mount(EventsPanel, { attachTo: document.body })
    await flushPromises()
    expect($('.events-panel')?.textContent).not.toContain('audit_read')
    expect($('.events-panel')?.textContent).toContain('ann')
    w.unmount()
  })
})
