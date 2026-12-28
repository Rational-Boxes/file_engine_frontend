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

/**
 * The tenant switcher must show only the signed-in user's own tenants.
 *
 * Reported from production: signing in to the arcdigital workspace as a user
 * who belongs to arcdigital alone, the switcher listed ergc too. The bridge's
 * /v1/tenants answered correctly (one tenant); the SPA merged that with the
 * list a PREVIOUS user had left in this origin's localStorage, because it
 * "never shrinks" the known set to ride out an LDAP blip. The server still
 * refused every ergc request, but another organisation's name was shown.
 *
 * Uses the real localStorage-backed tokenStorage: the bug is what one session
 * leaves behind for the next.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const { listTenants } = vi.hoisted(() => ({ listTenants: vi.fn() }))
vi.mock('@/services/authService', () => ({
  authService: { listTenants, whoami: vi.fn(), logout: vi.fn(), refresh: vi.fn(), ldapLogin: vi.fn() },
}))

import { useAuthStore } from '@/stores/auth'
import { tokenStorage } from '@/utils/tokenStorage'

const OWNER = 'owner@example.com'
const DEMO = 'demo@example.com'

function signedInAs(user: string, tenant: string) {
  const auth = useAuthStore()
  auth.user = user
  auth.tenant = tenant
  return auth
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  listTenants.mockReset()
})

describe('tenant switcher list is per user', () => {
  it("another user's remembered tenants never reach the switcher", async () => {
    tokenStorage.setTenants(['arcdigital', 'ergc', 'default'], OWNER)
    listTenants.mockResolvedValue({ tenants: ['arcdigital'], current: 'arcdigital' })
    const auth = signedInAs(DEMO, 'arcdigital')
    await auth.loadTenants()
    expect(auth.tenants).toEqual(['arcdigital'])
    expect(tokenStorage.getTenants(DEMO)).toEqual(['arcdigital'])
  })

  it('a bare list left by an older build is ignored', async () => {
    localStorage.setItem('fileengine_tenants', JSON.stringify(['arcdigital', 'ergc']))
    listTenants.mockResolvedValue({ tenants: ['arcdigital'], current: 'arcdigital' })
    const auth = signedInAs(DEMO, 'arcdigital')
    await auth.loadTenants()
    expect(auth.tenants).toEqual(['arcdigital'])
  })

  it("on a failed fetch, a foreign list is not used as the fallback", async () => {
    tokenStorage.setTenants(['arcdigital', 'ergc'], OWNER)
    listTenants.mockRejectedValue(new Error('network'))
    const auth = signedInAs(DEMO, 'arcdigital')
    await auth.loadTenants()
    expect(auth.tenants).toEqual(['arcdigital'])
  })

  it("the same user's list still rides out a single-tenant LDAP blip", async () => {
    tokenStorage.setTenants(['arcdigital', 'ergc'], OWNER)
    listTenants.mockResolvedValue({ tenants: ['arcdigital'], current: 'arcdigital' })
    const auth = signedInAs(OWNER, 'arcdigital')
    await auth.loadTenants()
    expect(auth.tenants.sort()).toEqual(['arcdigital', 'ergc'])
  })

  it('the owner match ignores case, as user ids are emails', () => {
    tokenStorage.setTenants(['a', 'b'], 'Owner@Example.com')
    expect(tokenStorage.getTenants(OWNER)).toEqual(['a', 'b'])
    expect(tokenStorage.getTenants(null)).toEqual([])
  })
})
