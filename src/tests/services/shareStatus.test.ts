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

// F8: one link state had three names ("Locked out", "Blocked", "Locked") and the
// admin badge printed raw words. One map, used everywhere.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { SHARE_STATUS_LABELS, shareStatusLabel } from '@/services/shareStatus'

describe('share link status words', () => {
  it('has exactly one word for each state', () => {
    expect(SHARE_STATUS_LABELS).toEqual({
      active: 'Active', expired: 'Expired', revoked: 'Revoked',
      exhausted: 'Used up', blocked: 'Locked', not_working: 'Not working',
    })
  })

  it('never shows a raw server word', () => {
    expect(shareStatusLabel('exhausted')).toBe('Used up')
    expect(shareStatusLabel('blocked')).toBe('Locked')
  })

  it('an unknown or missing status reads as something human', () => {
    expect(shareStatusLabel('paused_for_review')).toBe('Paused for review')
    expect(shareStatusLabel(undefined)).toBe('Unknown')
  })

  it('no component spells a status its own way any more', () => {
    const root = join(__dirname, '..', '..')
    const files: string[] = []
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n)
        if (statSync(p).isDirectory()) { if (n !== 'tests') walk(p) } else if (/\.(vue|ts)$/.test(n)) files.push(p)
      }
    }
    walk(join(root, 'components')); walk(join(root, 'views'))
    // Guard: a wrong root would scan nothing and pass vacuously.
    expect(files.length).toBeGreaterThan(20)
    for (const f of files) {
      const src = readFileSync(f, 'utf8')
      expect(src, f).not.toMatch(/['"]Locked out['"]|>\s*Locked out\s*<|['"]Blocked['"]/)
    }
  })
})
