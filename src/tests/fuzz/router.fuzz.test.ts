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

// Seeded fuzzing of the navigation policy (router authGuard) on a bare host:
// random paths, random identities (including look-alike role names), random
// ?redirect= values. Properties: signed out never reaches a protected route;
// a non-admin never reaches an admin route it is not named for; the /login
// bounce only ever lands on a single-slash in-app path.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { rng, iterations, where, anyString, NASTY_STRINGS } from './prng'

vi.mock('@/utils/tenantHost', async () => {
  const actual = await vi.importActual<object>('@/utils/tenantHost')
  return { ...actual, isLoginOrigin: vi.fn(() => false), activeTenantFromHost: vi.fn(() => null) }
})

import router, { authGuard } from '@/router'
import { useAuthStore, resetBootForTests } from '@/stores/auth'
import { tokenStorage } from '@/utils/tokenStorage'

const N = iterations()
const ROLES = ['administrators', 'system_admin', 'editor', 'extraction_editors', 'erasure_admins',
               'ADMINISTRATORS', 'Administrators', 'аdministrators', 'administrators ', ' system_admin',
               'administrators\0', 'system-admin', 'admin', 'administrator', '']
const PATHS = ['/dashboard', '/files', '/admin/tenant', '/admin/ops', '/admin/shares', '/admin/security',
               '/profile', '/login', '/search', '/chat', '/no-such-page', '/admin', '/admin/ops/../tenant',
               '/%61dmin/ops', '/ADMIN/OPS', '/admin/ops/', '/admin//ops', '/s/abc.def', '/invite', '/reset']

beforeEach(() => {
  setActivePinia(createPinia())
  resetBootForTests()
  tokenStorage.clearTokens()
})

describe('fuzz: authGuard', () => {
  it('keeps the policy for any path, identity and redirect', () => {
    const r = rng()
    let decided = 0
    const tally = { signedOut: 0, adminGate: 0, loginBounce: 0, allowed: 0 }
    for (let i = 0; i < N; i++) {
      setActivePinia(createPinia())
      const auth = useAuthStore()
      const signedIn = r.bool(0.7)
      const roles = Array.from({ length: r.int(0, 3) }, () => (r.bool(0.85) ? r.pick(ROLES) : anyString(r)))
      if (signedIn) {
        auth.token = 'a-session'
        auth.applyIdentity({ user: 'someone@example.com', tenant: 'default', roles } as never)
      }
      const base = r.bool(0.8) ? r.pick(PATHS) : '/' + anyString(r).slice(0, 200)
      const redirect = r.pick([...NASTY_STRINGS, '/files?file=1', '/admin/ops', anyString(r)])
      const signedout = r.bool(0.2) ? '1' : r.pick(['0', '', 'true', '1 '])
      let to
      try {
        to = router.resolve({ path: base, query: { redirect, signedout } })
      } catch {
        continue // unparseable as a location at all: not a navigation the guard sees
      }
      const msg = where('authGuard', i, { base, signedIn, roles, redirect, signedout })
      const out = authGuard({ ...to, name: to.name ?? undefined }) as unknown
      decided++
      expect(out instanceof Promise, msg).toBe(false)        // identity known: decided synchronously
      const isAdmin = signedIn && (roles.includes('administrators') || roles.includes('system_admin'))

      if (to.meta.requiresAuth && !signedIn) {
        expect(out, msg).toEqual({ path: '/login', query: { redirect: to.fullPath } })
        tally.signedOut++
        continue
      }
      if (to.meta.requiresAdmin && !isAdmin) {
        const extra = (to.meta.alsoForRoles as string[] | undefined) ?? []
        const named = extra.some((x) => roles.some((rl) => rl.toLowerCase() === x.toLowerCase()))
        expect(out, msg).toEqual(named ? undefined : { path: '/files' })
        tally.adminGate++
        continue
      }
      if (to.path === '/login' && signedIn && to.query.signedout !== '1') {
        const p = (out as { path: string }).path
        expect(typeof p, msg).toBe('string')
        expect(p.startsWith('/') && !p.startsWith('//'), msg).toBe(true)
        expect(p === '/dashboard' || p === redirect, msg).toBe(true)
        tally.loginBounce++
        continue
      }
      expect(out, msg).toBeUndefined()
      tally.allowed++
    }
    // Guard against a vacuous run: most inputs must reach the guard, and each
    // branch of the policy must have been exercised at least once.
    expect(decided).toBeGreaterThan(N * 0.8)
    if (N >= 100) for (const [k, v] of Object.entries(tally)) expect(v, `branch ${k} never exercised`).toBeGreaterThan(0)
  })
})
