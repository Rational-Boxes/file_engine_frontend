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

// Seeded fuzzing of ShareTab's client-side validation, through the component
// (the rules are not exported): follow-link addresses on a video link, and the
// recipient list and the "Limit downloads" count. Iterations are a quarter of FUZZ_ITERATIONS — each one is a
// DOM round-trip.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { rng, iterations, where, anyString, anyNumber, NASTY_STRINGS } from './prng'

const { create, listForNode, revoke, capabilities, state, features } = vi.hoisted(() => ({
  create: vi.fn(), listForNode: vi.fn(), revoke: vi.fn(), capabilities: vi.fn(),
  state: vi.fn(), features: { media: true } as Record<string, boolean>,
}))
vi.mock('@/services/shareService', async () => {
  const actual = await vi.importActual<object>('@/services/shareService')
  const svc = { create, listForNode, revoke, capabilities }
  return { ...actual, shareService: svc, default: svc }
})
vi.mock('@/services/mediaService', async () => {
  const actual = await vi.importActual<object>('@/services/mediaService')
  return { ...actual, mediaService: { state }, default: { state } }
})
vi.mock('@/composables/useCapabilities', () => ({
  useCapabilities: () => ({ features: reactive(features), ready: { value: true } }),
}))

import ShareTab from '@/components/ShareTab.vue'
import { ShareKind } from '@/services/shareService'

const N = iterations(0.25)
const CAPS = { enabled: true, media: { available: true, open_mode: true, playback_tracking: true,
                                      max_bytes: 4 * 2 ** 30, default_max_bytes: 50 * 2 ** 30 } }

function mountTab(name: string) {
  return mount(ShareTab, {
    props: { resourceUid: 'n-1', isFolder: false, name },
    global: { stubs: { HelpIcon: true, MediaLinkDetail: true, ShareLinkDetail: true } },
  })
}

beforeEach(() => {
  for (const f of [create, listForNode, revoke, capabilities, state]) f.mockReset()
  features.media = true
  listForNode.mockResolvedValue([])
  capabilities.mockResolvedValue(CAPS)
  state.mockResolvedValue({ file_uid: 'n-1', source_version: 'v1', mime: 'video/mp4', jobs: [], renditions: [] })
  create.mockResolvedValue({ link_uid: 'L1', kind: ShareKind.FILE, url: 'https://a/s/L1.s',
                             expires_at: '2027-01-01T00:00:00Z' })
})

/** The documented rule, stated independently: a full http(s) address, a host, no credentials. */
function acceptable(url: string): boolean {
  const u = url.trim()
  if (!u) return true
  let p: URL
  try { p = new URL(u) } catch { return false }
  return (p.protocol === 'http:' || p.protocol === 'https:') && !!p.hostname && !p.username && !p.password
}

const URLISH = [
  'https://example.com/report', 'http://example.org', 'https://user:pass@example.com/', 'https://user@example.com',
  'https://:pw@example.com', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://example.com',
  '//example.com', '/relative/path', 'example.com', 'https://', 'https:///x', 'https://exa mple.com',
  'https://example.com/%2e%2e/%2e%2e/', 'https://127.0.0.1:99999/', 'https://[::1]/', 'HTTPS://EXAMPLE.COM',
  ' https://example.com ', 'https://аpple.com/', 'https://example.com/\0', 'https://example.com/' + 'x'.repeat(100_000),
  'blob:https://example.com/1', 'mailto:a@example.com', 'https://example.com@evil.example/',
]

describe('fuzz: ShareTab follow-link address on a video link', () => {
  it('Create is offered exactly when every address is a credential-free http(s) URL', async () => {
    const r = rng()
    const w = mountTab('Intro.mp4')
    await flushPromises()
    await w.get('[data-test="kind"]').setValue(String(ShareKind.MEDIA))
    await flushPromises()
    await w.get('[data-test="modes"] input[value="claimed"]').setValue(true)
    const inputs = [...URLISH, ...NASTY_STRINGS]
    for (let i = 0; i < N; i++) inputs.push(r.pick([r.pick(URLISH) + anyString(r), 'https://' + anyString(r), anyString(r)]))
    for (let i = 0; i < inputs.length; i++) {
      const url = inputs[i]
      const title = r.bool(0.5) ? r.string(10) : ''
      await w.findAll('[data-test="follow-link-title"]')[0].setValue(title)
      await w.findAll('[data-test="follow-link-url"]')[0].setValue(url)
      const msg = where('ShareTab/follow-link', i, { url, title })
      const disabled = w.get('[data-test="create"]').attributes('disabled') !== undefined
      const bad = !acceptable(url) || (!url.trim() && !!title.trim())
      expect(disabled, msg).toBe(bad)
      expect(w.find('[data-test="follow-link-error"]').exists(), msg).toBe(bad)
      // Whatever the rule says, nothing with a script/data scheme or credentials is ever sendable.
      if (!disabled && url.trim()) {
        const p = new URL(url.trim())
        expect(['http:', 'https:'], msg).toContain(p.protocol)
        expect(p.username + p.password, msg).toBe('')
      }
    }
  })
})

describe('fuzz: ShareTab recipient list', () => {
  it('sends lower-cased, separator-free addresses in the order typed', async () => {
    const r = rng()
    const pieces = ['a@example.com', 'B@Example.COM', 'c@x.io', 'ДМИТРИЙ@пример.рф', 'İ@x.tr', 'x'.repeat(500)]
    for (let i = 0; i < N; i++) {
      const w = mountTab('Contract.pdf')
      await flushPromises()
      const tokens = Array.from({ length: r.int(1, 6) }, () => (r.bool(0.7) ? r.pick(pieces) : anyString(r).slice(0, 80)))
      const typed = tokens.map((t) => t + r.pick([',', ';', ' ', '\t', '\n', ', ', ' ;; ', ''])).join(r.pick([' ', ',']))
      const box = w.get('input[placeholder^="name@example.com"]')
      await box.setValue(typed)
      const msg = where('ShareTab/recipients', i, typed)
      // A single-line <input> drops CR/LF from its value (HTML value
      // sanitisation), so split what the field actually holds.
      const held = (box.element as HTMLInputElement).value
      const want = held.split(/[,;\s]+/).filter(Boolean)
      const disabled = w.get('[data-test="create"]').attributes('disabled') !== undefined
      expect(disabled, msg).toBe(want.length === 0)
      if (disabled) { w.unmount(); continue }
      create.mockClear()
      await w.get('[data-test="create"]').trigger('click')
      await flushPromises()
      const sent: string[] = create.mock.calls[0][1].recipients
      expect(sent, msg).toEqual(want.map((t) => t.toLowerCase()))
      for (const s of sent) {
        expect(s, msg).toBe(s.toLowerCase())
        expect(s, msg).not.toMatch(/[,;\s]/)
        expect(s.length, msg).toBeGreaterThan(0)
      }
      w.unmount()
    }
  })
})

describe('fuzz: ShareTab "Limit downloads" count (B5)', () => {
  it('Create is offered exactly when the count is a whole number 1..100, and that number is sent', async () => {
    features.media = false
    const r = rng()
    const typedPool = ['0', '-0', '1', '100', '101', '-1', '1.5', '1e2', '1e400', '', ' ', 'abc', '5x', '0x10']
    for (let i = 0; i < N; i++) {
      const w = mountTab('Contract.pdf')
      await flushPromises()
      const typed = r.bool(0.5) ? r.pick(typedPool) : r.bool() ? String(r.int(-5, 120)) : String(anyNumber(r))
      await w.get('input[placeholder^="name@example.com"]').setValue('a@example.com')
      const box = w.get('[data-test="uses-budget"]')
      await box.setValue(typed)
      const msg = where('ShareTab/uses-budget', i, typed)
      // What v-model.number makes of what the field actually holds.
      const held = (box.element as HTMLInputElement).value
      const n = Number.isNaN(parseFloat(held)) ? held : parseFloat(held)
      const ok = typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100
      const disabled = w.get('[data-test="create"]').attributes('disabled') !== undefined
      expect(disabled, msg).toBe(!ok)
      expect(w.find('[data-test="uses-budget-error"]').exists(), msg).toBe(!ok)
      create.mockClear()
      await w.get('[data-test="create"]').trigger('click')
      await flushPromises()
      if (ok) expect(create.mock.calls[0][1].max_uses, msg).toBe(n)
      else expect(create, msg).not.toHaveBeenCalled()
      w.unmount()
    }
  })
})
