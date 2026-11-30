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

// F15: audit entries showed uids, never names. Names are resolved in the
// browser, as the viewer, so the log never shows a name its reader could not
// otherwise see (audit_service deliberately stores none).
import { describe, it, expect, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { useAuditNames, UNAVAILABLE } from '@/composables/useAuditNames'

const U1 = '077bf350-c776-44ed-a006-83bf5e60b44d'
const U2 = 'f6fe61e0-8eda-4fde-8265-4646714a7bbd'
const U3 = '11111111-2222-3333-4444-555555555555'

function httpError(status: number) {
  return Object.assign(new Error(`HTTP ${status}`), { response: { status } })
}

describe('useAuditNames', () => {
  it('resolves each uid once, as the viewer', async () => {
    const stat = vi.fn(async (uid: string) => ({ name: `name-${uid.slice(0, 4)}` }))
    const n = useAuditNames(stat)
    n.resolve([U1, U1, U2])
    n.resolve([U1])
    await flushPromises()
    expect(stat).toHaveBeenCalledTimes(2)
    expect(n.label(U1)).toBe('name-077b')
    expect(n.label(U2)).toBe('name-f6fe')
  })

  it('an item the viewer cannot see, or that is gone, says so', async () => {
    const stat = vi.fn(async (uid: string) => {
      throw httpError(uid === U1 ? 404 : 403)
    })
    const n = useAuditNames(stat)
    n.resolve([U1, U2])
    await flushPromises()
    expect(n.label(U1)).toBe(UNAVAILABLE)
    expect(n.label(U2)).toBe(UNAVAILABLE)
    expect(UNAVAILABLE).toBe('(no longer available)')
  })

  it('a network failure is retried later, not recorded as unavailable', async () => {
    let fail = true
    const stat = vi.fn(async () => {
      if (fail) throw new Error('network down')
      return { name: 'ok.pdf' }
    })
    const n = useAuditNames(stat)
    n.resolve([U1])
    await flushPromises()
    expect(n.label(U1)).toBeNull()
    fail = false
    n.resolve([U1])
    await flushPromises()
    expect(n.label(U1)).toBe('ok.pdf')
  })

  it('asks at most six at a time', async () => {
    let inFlight = 0
    let peak = 0
    const stat = vi.fn(async () => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight -= 1
      return { name: 'x' }
    })
    const n = useAuditNames(stat)
    const uids = Array.from({ length: 20 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`)
    n.resolve(uids)
    await new Promise((r) => setTimeout(r, 200))
    expect(stat).toHaveBeenCalledTimes(20)
    expect(peak).toBeLessThanOrEqual(6)
  })

  it('leaves non-file targets alone (roles, principals, blanks)', async () => {
    const stat = vi.fn(async () => ({ name: 'x' }))
    const n = useAuditNames(stat)
    n.resolve(['editors', '', null, undefined, 'user:bob', U3])
    await flushPromises()
    expect(stat).toHaveBeenCalledTimes(1)
    expect(stat).toHaveBeenCalledWith(U3)
  })
})
