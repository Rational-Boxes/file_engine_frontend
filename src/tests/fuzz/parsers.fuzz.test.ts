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

// Seeded fuzzing of the pure parsers / guards in src/utils and src/services.
// Every target mixes deliberately out-of-range input (see prng.ts) into random
// input, and asserts a property of the OUTPUT — not merely "did not throw".
// Reproduce a failure with the FUZZ_SEED printed in its message.

import { describe, it, expect } from 'vitest'
import {
  rng, iterations, where, anyString, anyNumber, NASTY_STRINGS, NASTY_NUMBERS, WRONG_TYPES,
} from './prng'
import { safeRedirect } from '@/utils/redirect'
import { tenantFromHostname } from '@/utils/tenantHost'
import { formatSize, truncateMiddle, formatVersionMinute, formatVersionTimestamp, versionFilename } from '@/utils/format'
import { parseRetryAfter } from '@/services/serverBusy'
import { extractFileRefUids, linkifyFileRefs } from '@/utils/fileRefs'
import { decodePermissions, canDo, PERM_BITS, type FileAction, type AccessLevel } from '@/utils/permissions'
import { sortFiles, type SortKey } from '@/utils/sortFiles'
import { looksLikeUid } from '@/utils/folderPath'
import { isSystemRole, withoutSystemRoles } from '@/utils/systemRoles'
import type { FileItem } from '@/stores/files'

const N = iterations()

describe('fuzz: safeRedirect (open-redirect guard)', () => {
  it('returns the input only when it is a single-slash path, else /dashboard', () => {
    const r = rng()
    const inputs: unknown[] = [...NASTY_STRINGS, ...WRONG_TYPES]
    for (let i = 0; i < N; i++) inputs.push(r.bool() ? '/' + anyString(r) : anyString(r))
    inputs.forEach((raw, i) => {
      const out = safeRedirect(raw)
      const msg = where('safeRedirect', i, raw)
      expect(typeof out, msg).toBe('string')
      if (out !== '/dashboard') {
        expect(out, msg).toBe(raw)
        expect(out.startsWith('/') && !out.startsWith('//'), msg).toBe(true)
      }
      // Never an absolute URL with a scheme, whatever came in.
      expect(out, msg).not.toMatch(/^[a-z][a-z0-9+.-]*:/i)
      if (typeof raw !== 'string') expect(out, msg).toBe('/dashboard')
      // Same origin as the browser's own URL parser sees it (backslash, tab
      // and newline forms of //host included: B2).
      expect(new URL(out, 'https://acme.example.com').origin, msg).toBe('https://acme.example.com')
    })
  })
})

describe('fuzz: tenantFromHostname', () => {
  const RESERVED = ['www', 'app', 'api', 'csai', 'login']
  it('yields null or a bare, lower-case, non-reserved, non-numeric first label', () => {
    const r = rng()
    const labels = ['acme', 'ACME', 'acme-webdav', 'login', 'login-media', 'www', 'api', '123', '10',
                    '-x', 'a', 'аcme', 'x'.repeat(300), '', '..', 'xn--80ak6aa92e']
    const inputs: string[] = [...NASTY_STRINGS, 'localhost', '127.0.0.1', '[::1]', 'acme.example.com.',
                              '.example.com', 'ACME.Example.COM']
    for (let i = 0; i < N; i++) {
      const parts = Array.from({ length: r.int(0, 4) }, () => (r.bool(0.6) ? r.pick(labels) : anyString(r)))
      inputs.push(parts.join(r.bool(0.9) ? '.' : '-') + (r.bool(0.1) ? '.' : ''))
    }
    inputs.forEach((host, i) => {
      const msg = where('tenantFromHostname', i, host)
      let t: string | null = null
      expect(() => { t = tenantFromHostname(host) }, msg).not.toThrow()
      if (t === null) return
      const tenant = t as string
      expect(tenant.length, msg).toBeGreaterThan(0)
      expect(tenant, msg).toBe(tenant.toLowerCase())
      expect(tenant, msg).not.toContain('.')
      expect(RESERVED, msg).not.toContain(tenant)
      expect(tenant, msg).not.toMatch(/^\d+$/)
      expect(host.toLowerCase().startsWith(tenant), msg).toBe(true)
      // The leading label had a dot after it (there is no tenant on a bare host).
      expect(host.indexOf('.'), msg).toBeGreaterThan(0)
    })
  })

  it('strips the -<interface> suffix but never yields a hyphenated tenant from one', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const tenant = r.string(12, 'abcdefghijklmnopqrstuvwxyz')
      const iface = r.pick(['webdav', 'media', 'mcp', 'bcf', 'x', anyString(r).replace(/[.]/g, '')])
      const host = `${tenant}-${iface}.example.com`
      const got = tenantFromHostname(host)
      const msg = where('tenantFromHostname/iface', i, host)
      if (!tenant || RESERVED.includes(tenant)) expect(got === null || got === `-${iface}`.toLowerCase() || !got.includes('.'), msg).toBe(true)
      else expect(got, msg).toBe(tenant)
    }
  })
})

describe('fuzz: formatSize', () => {
  const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB']
  const SHAPE = /^\d+(\.\d)? (B|KB|MB|GB|TB|PB|EB|ZB|YB)$/
  it('is "0 B" for zero, negatives and NaN', () => {
    for (const b of [0, -0, -1, -Number.MAX_VALUE, -Infinity, NaN, -(2 ** 63)]) {
      expect(formatSize(b), where('formatSize', 0, b)).toBe('0 B')
    }
  })

  // The unit table runs to YB (B1 fixed it stopping at TB); this property
  // covers everything the table can express.
  const TOP = 1023 * 1024 ** 8
  it('in range [1, 1023 YB] gives "<n> <unit>" with n below 1024.05', () => {
    const r = rng()
    const inputs = [1, 1023, 1024, 1025, 1024 ** 2, 1024 ** 3, 1024 ** 4, 1024 ** 5 - 1, 1024 ** 5,
                    2 ** 63, 2 ** 64, 1024 ** 8, TOP, 2 ** 31, 2 ** 32, 1023.9999]
    for (let i = 0; i < N; i++) inputs.push(1 + r.next() * (Math.min(1024 ** r.int(0, 9), TOP) - 1))
    inputs.forEach((b, i) => {
      const out = formatSize(b)
      const msg = where('formatSize', i, b)
      expect(out, msg).toMatch(SHAPE)
      expect(Number(out.split(' ')[0]), msg).toBeLessThan(1024.05)
      // Round-trip within the precision shown.
      const [num, unit] = out.split(' ')
      const back = Number(num) * 1024 ** UNITS.indexOf(unit)
      expect(Math.abs(back - b) / b, msg).toBeLessThan(unit === 'B' ? 0.5 : 0.05)
    })
  })
})

describe('fuzz: truncateMiddle', () => {
  it('keeps short text, otherwise fits max with an ellipsis built from both ends', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const s = anyString(r)
      const max = r.bool(0.8) ? r.int(2, 80) : r.pick([0, 1, -1, -100, NaN, Infinity, 2 ** 53])
      const msg = where('truncateMiddle', i, { s: s.slice(0, 60), len: s.length, max })
      const out = truncateMiddle(s, max)
      expect(typeof out, msg).toBe('string')
      if (s.length <= max) { expect(out, msg).toBe(s); continue }
      expect(out.length, msg).toBeLessThanOrEqual(s.length + 1)
      if (Number.isFinite(max) && max >= 2) {
        expect(out.length, msg).toBe(max)
        const [head, tail] = out.split('…')
        expect(s.startsWith(head), msg).toBe(true)
        expect(s.endsWith(tail), msg).toBe(true)
      }
    }
  })
})

describe('fuzz: parseRetryAfter', () => {
  it('always yields a finite, non-negative number of seconds', () => {
    const r = rng()
    const inputs: unknown[] = [...NASTY_STRINGS, ...WRONG_TYPES, ...NASTY_NUMBERS.map(String),
                               'Wed, 21 Oct 2015 07:28:00 GMT', 'Fri, 31 Dec 9999 23:59:59 GMT']
    for (let i = 0; i < N; i++) {
      inputs.push(r.pick([String(anyNumber(r)), anyString(r), new Date(Date.now() + r.int(-1e9, 1e9)).toUTCString()]))
    }
    inputs.forEach((h, i) => {
      const s = parseRetryAfter(h)
      const msg = where('parseRetryAfter', i, h)
      expect(Number.isFinite(s), msg).toBe(true)
      expect(s, msg).toBeGreaterThanOrEqual(0)
      if (typeof h === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(h) && Number(h) <= Number.MAX_VALUE) {
        expect(s, msg).toBe(Number(h))                             // delta-seconds round-trip
      }
    })
  })
})

describe('fuzz: version timestamps', () => {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  it('a well-formed core version name renders as its local minute', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const ms = r.int(0, 253402300799999)                       // up to 9999-12-31
      const d = new Date(ms)
      const v = `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}_`
        + `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
        + (r.bool() ? `.${pad(d.getUTCMilliseconds(), 3)}` : '') + (r.bool(0.2) ? `-${r.int(0, 9)}` : '')
      const msg = where('formatVersionMinute', i, v)
      const want = `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
        + `${pad(d.getHours())}:${pad(d.getMinutes())}`
      expect(formatVersionMinute(v), msg).toBe(want)
      expect(formatVersionTimestamp(v), msg).toBe(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(),
        d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(),
        v.includes('.') ? d.getUTCMilliseconds() : 0)).toLocaleString())
    }
  })

  it('anything else comes back as a non-empty string, never a throw', () => {
    const r = rng()
    const inputs = [...NASTY_STRINGS, '99999999_999999', '20261340_256161', '2026-13-45T99:99',
                    '00000000_000000', '20261230_120000.', '20261230_120000-10']
    for (let i = 0; i < N; i++) inputs.push(anyString(r))
    inputs.forEach((v, i) => {
      const msg = where('formatVersion*', i, v)
      for (const f of [formatVersionMinute, formatVersionTimestamp]) {
        const out = f(v)
        expect(typeof out, msg).toBe('string')
        expect(out.length, msg).toBeGreaterThan(0)
      }
      const name = versionFilename(v, '20261230_120000')
      if (v) expect(name, msg).toContain(' (20261230_120000)')
      else expect(name, msg).toBe('20261230_120000')          // documented: no name -> the stamp
    })
  })
})

describe('fuzz: file references in chat answers', () => {
  const HEX = '0123456789abcdefABCDEF-'
  it('extracts only (file <hex>) uids, unique, and every one is in the text', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const pieces: string[] = []
      for (let k = r.int(0, 6); k > 0; k--) {
        pieces.push(r.bool(0.6) ? `(file ${r.string(40, HEX)})` : anyString(r).slice(0, 300))
      }
      const text = pieces.join(r.pick([' ', '', '\n', '(', ')']))
      const msg = where('extractFileRefUids', i, text)
      const uids = extractFileRefUids(text)
      expect(new Set(uids).size, msg).toBe(uids.length)
      for (const u of uids) {
        expect(u, msg).toMatch(/^[0-9a-fA-F-]{8,}$/)
        expect(text.includes(u), msg).toBe(true)
      }
    }
    expect(extractFileRefUids(undefined as unknown as string)).toEqual([])
  })

  it('linkify never lets a file NAME inject markup', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const uid = r.string(36, HEX).padEnd(8, 'a')
      const name = anyString(r).slice(0, 500) + r.pick(['<script>x</script>', '"><img onerror=1>', "'", '&'])
      const text = `see (file ${uid}) and (file ${uid})`
      const out = linkifyFileRefs(text, { [uid]: name })
      const msg = where('linkifyFileRefs', i, name)
      const anchors = out.match(/<a [^>]*>[^<]*<\/a>/g) ?? []
      expect(anchors, msg).toHaveLength(2)
      for (const a of anchors) {
        const label = a.replace(/^<a [^>]*>/, '').replace(/<\/a>$/, '')
        expect(label, msg).not.toMatch(/[<>"]/)
        expect(a, msg).toMatch(new RegExp(`^<a href="#" class="file-ref" data-file-uid="${uid}">`))
      }
      // Nothing outside the two anchors carries a tag.
      expect(out.replace(/<a [^>]*>[^<]*<\/a>/g, ''), msg).not.toMatch(/[<>]/)
    }
  })
})

describe('fuzz: permission bits and action gating', () => {
  const ALL = PERM_BITS.reduce((m, p) => m | p.bit, 0)
  it('decodePermissions round-trips the known bits of any mask and invents none', () => {
    const r = rng()
    const masks: number[] = [...NASTY_NUMBERS]
    for (let i = 0; i < N; i++) masks.push(r.bool(0.7) ? r.int(0, 0x7fff) : r.int(-(2 ** 31), 2 ** 31))
    masks.forEach((mask, i) => {
      const msg = where('decodePermissions', i, mask)
      const bits = decodePermissions(mask)
      expect(new Set(bits.map((b) => b.key)).size, msg).toBe(bits.length)
      for (const b of bits) expect(mask & b.bit, msg).not.toBe(0)
      expect(bits.reduce((m, b) => m | b.bit, 0), msg).toBe(mask & ALL)
    })
  })

  it('canDo fails closed for unknown actions/levels and is monotonic in level', () => {
    const r = rng()
    const actions: string[] = ['open', 'download', 'info', 'rename', 'delete', 'cut', 'copy', 'paste']
    const levels: string[] = ['user', 'editor', 'admin']
    const junk = ['', 'ADMIN', 'Admin', 'root', '__proto__', 'constructor', 'toString', 'hasOwnProperty',
                  'аdmin', 'admin\0', ' admin', 'valueOf']
    for (let i = 0; i < N; i++) {
      const a = r.bool(0.7) ? r.pick(actions) : r.bool() ? r.pick(junk) : anyString(r)
      const l = r.bool(0.7) ? r.pick(levels) : r.bool() ? r.pick(junk) : anyString(r)
      const ok = canDo(a as FileAction, l as AccessLevel)
      const msg = where('canDo', i, { a, l })
      expect(typeof ok, msg).toBe('boolean')
      if (!actions.includes(a) || !levels.includes(l)) expect(ok, msg).toBe(false)
      if (ok) for (const higher of levels.slice(levels.indexOf(l))) expect(canDo(a as FileAction, higher as AccessLevel), msg).toBe(true)
    }
    // The ladder's two ends, stated.
    for (const a of actions) expect(canDo(a as FileAction, 'admin')).toBe(true)
    for (const a of ['rename', 'delete', 'cut', 'paste']) expect(canDo(a as FileAction, 'user')).toBe(false)
  })
})

describe('fuzz: sortFiles', () => {
  const KEYS: SortKey[] = ['name', 'size', 'created', 'modified', 'createdBy', 'modifiedBy']
  const item = (r: ReturnType<typeof rng>, i: number): FileItem => ({
    uid: `u${i}`, name: anyString(r).slice(0, 50), isDirectory: r.bool(0.3),
    size: r.bool(0.8) ? r.int(0, 1e9) : r.pick(NASTY_NUMBERS),
    createdAt: r.bool(0.8) ? r.int(0, 2e9) : r.pick(NASTY_NUMBERS),
    modifiedAt: r.int(0, 2e9), createdBy: anyString(r).slice(0, 20), modifiedBy: r.string(6),
    renditionCount: 0, hasRenditions: false,
  }) as unknown as FileItem

  it('returns a permutation, folders first, without mutating the input', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const items = Array.from({ length: r.int(0, 30) }, (_, k) => item(r, k))
      const before = items.map((x) => x.uid)
      const key = r.pick(KEYS)
      const dir = r.pick(['asc', 'desc'] as const)
      const out = sortFiles(items, key, dir)
      const msg = where('sortFiles', i, { key, dir, n: items.length })
      expect(items.map((x) => x.uid), msg).toEqual(before)
      expect([...out.map((x) => x.uid)].sort(), msg).toEqual([...before].sort())
      const firstFile = out.findIndex((x) => !x.isDirectory)
      if (firstFile >= 0) expect(out.slice(firstFile).every((x) => !x.isDirectory), msg).toBe(true)
      if (key === 'size') {
        const sizes = out.filter((x) => !x.isDirectory && Number.isFinite(x.size)).map((x) => x.size)
        if (sizes.length === out.filter((x) => !x.isDirectory).length) {
          for (let k = 1; k < sizes.length; k++) {
            if (dir === 'asc') expect(sizes[k], msg).toBeGreaterThanOrEqual(sizes[k - 1])
            else expect(sizes[k], msg).toBeLessThanOrEqual(sizes[k - 1])
          }
        }
      }
    }
  })
})

describe('fuzz: small identity predicates', () => {
  it('looksLikeUid accepts only a canonical 8-4-4-4-12 uuid', () => {
    const r = rng()
    const hex = '0123456789abcdef'
    for (let i = 0; i < N; i++) {
      const g = (n: number) => r.string(n, hex).padEnd(n, '0').slice(0, n)
      const uuid = `${g(8)}-${g(4)}-${g(4)}-${g(4)}-${g(12)}`
      expect(looksLikeUid(uuid), where('looksLikeUid', i, uuid)).toBe(true)
      expect(looksLikeUid(uuid.toUpperCase())).toBe(true)
      const bad = r.pick([uuid + '\n', ' ' + uuid, uuid.slice(1), uuid + '0', uuid.replace('-', ''),
                          uuid.replace(/./, 'g'), anyString(r)])
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bad)) {
        expect(looksLikeUid(bad), where('looksLikeUid/bad', i, bad)).toBe(false)
      }
    }
    for (const w of WRONG_TYPES) expect(looksLikeUid(w)).toBe(false)
  })

  it('only the exact system role name is suppressed', () => {
    const r = rng()
    for (let i = 0; i < N; i++) {
      const names = Array.from({ length: r.int(0, 8) }, () =>
        r.pick(['file_services', 'FILE_SERVICES', 'file_services ', 'file_services_x', 'xfile_services',
                'editors', 'administrators', anyString(r)]))
      const kept = withoutSystemRoles(names)
      const msg = where('withoutSystemRoles', i, names)
      expect(kept, msg).toEqual(names.filter((n) => n !== 'file_services'))
      for (const n of names) expect(isSystemRole(n), msg).toBe(n === 'file_services')
    }
  })
})
