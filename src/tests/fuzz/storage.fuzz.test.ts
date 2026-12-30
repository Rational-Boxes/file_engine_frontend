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

// Seeded fuzzing of the per-user workspace memory (utils/lastTenant) and the
// per-user tenant list (utils/tokenStorage): random operation sequences
// against a model, plus hostile stored values. These are the two places a
// previous user's workspace leaked to the next one (1.9.96), so the property
// is "a user only ever gets back their own entry, and only a member tenant".

import { describe, it, expect, beforeEach } from 'vitest'
import { rng, iterations, where, anyString, NASTY_STRINGS, deepJson } from './prng'
import { chooseTenant, forgetTenantFor, getLastTenantFor, rememberTenantFor } from '@/utils/lastTenant'
import { tokenStorage } from '@/utils/tokenStorage'

const N = iterations()
const KEY = 'fe_last_tenant'
const norm = (u: string) => u.trim().toLowerCase()

beforeEach(() => {
  window.localStorage.clear()
  document.cookie = `${KEY}=; Max-Age=0; Path=/`
})

describe('fuzz: lastTenant against a model', () => {
  it('random remember/forget sequences match an MRU-of-8 per normalised user', () => {
    const r = rng()
    const people = ['alice@example.com', 'ALICE@example.com ', 'bob@example.com', 'аlice@example.com',
                    'carol', 'dave', 'erin', 'frank', 'grace', 'heidi', 'ivan', 'judy', 'x'.repeat(5000),
                    '\ud800', 'é', '\0']
    for (let run = 0; run < Math.max(1, Math.floor(N / 10)); run++) {
      window.localStorage.clear()
      let model: [string, string][] = []                  // MRU, normalised user -> tenant
      for (let step = 0; step < 30; step++) {
        const u = r.bool(0.85) ? r.pick(people) : anyString(r)
        const t = r.bool(0.85) ? r.pick(['acme', 'someco', 'arc', 'x', '']) : anyString(r)
        const msg = where('lastTenant', run * 30 + step, { u: u.slice(0, 40), t: t.slice(0, 40) })
        if (r.bool(0.75)) {
          rememberTenantFor(u, t)
          if (u && t) model = [[norm(u), t] as [string, string], ...model.filter(([k]) => k !== norm(u))].slice(0, 8)
        } else {
          forgetTenantFor(u)
          if (u) model = model.filter(([k]) => k !== norm(u))
        }
        const stored = JSON.parse(window.localStorage.getItem(KEY) ?? '[]') as unknown[]
        expect(stored.length, msg).toBeLessThanOrEqual(8)
        // Usernames are never stored in the clear.
        for (const p of people) if (p.includes('@')) expect(window.localStorage.getItem(KEY) ?? '', msg).not.toContain(p.trim())
        for (const p of people) {
          const want = model.find(([k]) => k === norm(p))?.[1] ?? null
          expect(getLastTenantFor(p), `${msg} reading ${p.slice(0, 30)}`).toBe(want)
        }
      }
    }
  })

  it('a hostile stored value reads as "nothing remembered", never a throw or a non-string', () => {
    const r = rng()
    const values = [...NASTY_STRINGS, JSON.stringify(deepJson(5000)), '[["k"]]', '[["k","t","x"]]',
                    '[[1,2]]', '[null]', '{"0":["k","t"]}', '"str"', '1e309', JSON.stringify([[{}, 't']])]
    for (let i = 0; i < N; i++) values.push(JSON.stringify(Array.from({ length: r.int(0, 20) }, () =>
      r.pick([[anyString(r), anyString(r)], [anyString(r)], anyString(r), null, 7, [[]]]))))
    values.forEach((v, i) => {
      window.localStorage.setItem(KEY, v)
      const msg = where('lastTenant/hostile', i, v)
      let got: unknown
      expect(() => { got = getLastTenantFor('alice@example.com') }, msg).not.toThrow()
      expect(got === null || typeof got === 'string', msg).toBe(true)
      // And remembering on top of it still works and leaves a well-formed list.
      rememberTenantFor('alice@example.com', 'acme')
      expect(getLastTenantFor('alice@example.com'), msg).toBe('acme')
    })
  })
})

describe('fuzz: chooseTenant', () => {
  it('only ever chooses a tenant the account is a member of', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const available = Array.from({ length: r.int(0, 5) }, () => (r.bool(0.7) ? r.pick(['acme', 'b', 'c']) : anyString(r)))
      const remembered = r.pick([null, '', 'acme', 'evil', anyString(r), ...available])
      const got = chooseTenant(available, remembered as string | null)
      const msg = where('chooseTenant', i, { available, remembered })
      if (!available.length) expect(got, msg).toBeNull()
      else {
        expect(available, msg).toContain(got)
        if (remembered && available.includes(remembered)) expect(got, msg).toBe(remembered)
        else expect(got, msg).toBe(available[0])
      }
    }
  })
})

describe('fuzz: tokenStorage tenant list is per user', () => {
  it('reads back only for the same (normalised) user, and only strings', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const writer = r.pick(['alice@example.com', 'bob@example.com', anyString(r)])
      const reader = r.pick([writer, writer.toUpperCase(), ` ${writer} `, 'bob@example.com', anyString(r), '', null])
      const tenants = Array.from({ length: r.int(0, 6) }, () => r.pick(['acme', 'b', anyString(r)]))
      tokenStorage.setTenants(tenants, writer)
      const got = tokenStorage.getTenants(reader as string | null)
      const msg = where('getTenants', i, { writer: writer.slice(0, 30), reader: String(reader).slice(0, 30), tenants: tenants.length })
      const same = !!reader && !!writer && tenants.length > 0 && norm(reader) === norm(writer)
      expect(got, msg).toEqual(same ? tenants : [])
    }
  })

  it('a hostile stored list never throws and yields only strings', () => {
    const r = rng()
    const values = [...NASTY_STRINGS, JSON.stringify(deepJson(3000)), '{"u":null,"t":["a"]}', '["a","b"]',
                    '{"t":"acme"}']
    for (let i = 0; i < N; i++) values.push(JSON.stringify({ u: r.pick(['', anyString(r)]), t: r.pick([[1, 'a', null, {}], 'a', null]) }))
    values.forEach((v, i) => {
      window.localStorage.setItem('fileengine_tenants', v)
      const msg = where('getTenants/hostile', i, v)
      let got: unknown
      expect(() => { got = tokenStorage.getTenants('alice@example.com') }, msg).not.toThrow()
      expect(Array.isArray(got) && (got as unknown[]).every((t) => typeof t === 'string'), msg).toBe(true)
    })
  })
})
