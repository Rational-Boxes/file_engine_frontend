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

// Product bugs found by the 2026-12-30 fuzzing pass. They were pinned as STRICT
// expected failures (`it.fails`); all five were fixed on fix/hardening-findings
// and these are now ordinary regression tests asserting the correct behaviour.
// Details: TESTING_REPORT.md, "Product bugs found" and "Resolved".

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

const { create, listForNode, revoke, capabilities, features } = vi.hoisted(() => ({
  create: vi.fn(), listForNode: vi.fn(), revoke: vi.fn(), capabilities: vi.fn(),
  features: { media: false } as Record<string, boolean>,
}))
vi.mock('@/services/shareService', async () => {
  const actual = await vi.importActual<object>('@/services/shareService')
  const svc = { create, listForNode, revoke, capabilities }
  return { ...actual, shareService: svc, default: svc }
})
vi.mock('@/composables/useCapabilities', () => ({
  useCapabilities: () => ({ features: reactive(features), ready: { value: true } }),
}))

import { formatSize } from '@/utils/format'
import { safeRedirect } from '@/utils/redirect'
import { tokenStorage } from '@/utils/tokenStorage'
import { getLastTenantFor } from '@/utils/lastTenant'
import { useAuthStore } from '@/stores/auth'
import ShareTab from '@/components/ShareTab.vue'
import { ShareKind } from '@/services/shareService'

beforeEach(() => {
  window.localStorage.clear()
  document.cookie = 'fe_last_tenant=; Max-Age=0; Path=/'
  for (const f of [create, listForNode, revoke, capabilities]) f.mockReset()
  listForNode.mockResolvedValue([])
  capabilities.mockResolvedValue({ enabled: true })
  create.mockResolvedValue({ link_uid: 'l1', kind: ShareKind.FILE, url: 'https://x/s/l1.s',
                             expires_at: '2027-01-01T00:00:00Z' })
})

describe('FIXED B1: formatSize names a unit past TB', () => {
  // units = B..TB, and the index is never clamped: 1 PB renders "1.0 undefined",
  // and float rounding already reaches index 5 at 1024^5 - 1.
  it('names a unit for sizes of a petabyte and more', () => {
    for (const b of [1024 ** 5 - 1, 1024 ** 5, 2 ** 63, 2 ** 64, 1024 ** 8, 2 ** 100, Number.MAX_VALUE, 0.5]) {
      expect(formatSize(b)).not.toMatch(/undefined|NaN/)
    }
    expect(formatSize(1024 ** 5)).toBe('1.0 PB')
    expect(formatSize(2 ** 63)).toBe('8.0 EB')
    expect(formatSize(1024 ** 8)).toBe('1.0 YB')
    expect(formatSize(Infinity)).toBe('0 B')
  })
})

describe('FIXED B2: safeRedirect refuses the backslash / tab forms of //host', () => {
  // The guard rejects "//host" but not "/\\host" or "/\t/host", which the WHATWG
  // URL parser (every browser) resolves to https://host/. Today every caller hands
  // the result to vue-router, which prefixes the current origin, so it lands on
  // the in-app NotFound page (checked in jsdom) — but the documented contract is
  // "never a protocol-relative URL", and one window.location caller would make it
  // an open redirect.
  it('never returns a path that resolves to another origin', () => {
    const origin = 'https://acme.example.com'
    for (const raw of ['/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/\\/evil.example',
                       '/\r/evil.example', '/ /evil.example', '/\x00/evil.example', '/files/\\x']) {
      expect(new URL(safeRedirect(raw), origin).origin).toBe(origin)
      expect(safeRedirect(raw)).toBe('/dashboard')
    }
    // Ordinary deep links still pass through untouched.
    expect(safeRedirect('/files?file=ab12&tenant=acme')).toBe('/files?file=ab12&tenant=acme')
  })
})

describe('FIXED B3: a corrupt stored token reads as signed out', () => {
  // getTokens() JSON.parses fileengine_auth with no try. The auth store's
  // state() calls it, so the SPA cannot even create its auth store until the
  // value is cleared by hand.
  it('getAccessToken() on unparseable storage is null, not a throw', () => {
    tokenStorage.clearTokens()                    // drop the in-memory copy
    window.localStorage.setItem('fileengine_auth', '{"accessToken":')
    expect(tokenStorage.getAccessToken()).toBeNull()
    // ...and the corrupt value is cleared, so it cannot bite again.
    expect(window.localStorage.getItem('fileengine_auth')).toBeNull()
  })

  it('a stored non-object (null, a number, an array) also reads as signed out', () => {
    for (const v of ['null', '42', '[]', '"x"']) {
      tokenStorage.clearTokens()
      window.localStorage.setItem('fileengine_auth', v)
      expect(tokenStorage.getAccessToken()).toBeNull()
      expect(tokenStorage.getRefreshToken()).toBeNull()
    }
  })

  it('the auth store can still be created', () => {
    tokenStorage.clearTokens()
    window.localStorage.setItem('fileengine_auth', '{')
    setActivePinia(createPinia())
    expect(useAuthStore().isAuthenticated).toBe(false)
  })
})

describe('FIXED B4: a malformed fe_last_tenant cookie is ignored', () => {
  // readCookie() decodeURIComponent()s the value outside readEntries' try. The
  // cookie is scoped to the PARENT domain, so any sibling subdomain can set it.
  it('a bad percent-escape reads as "nothing remembered"', () => {
    document.cookie = 'fe_last_tenant=%E0%A4%A; Path=/'
    expect(getLastTenantFor('alice@example.com')).toBeNull()
  })
})

describe('FIXED B5: "Limit downloads" only sends a count from 1 to the cap', () => {
  // The count box says min=1 max=100, but nothing enforces it before sending,
  // and max_uses 0 is the server's "unlimited" sentinel — so a user who asked
  // for a limit and typed 0 gets the opposite. Negative and >100 counts are
  // sent as typed, too (the server is the backstop for those).
  async function sendWith(count: number) {
    const w = mount(ShareTab, {
      props: { resourceUid: 'n-1', isFolder: false, name: 'Contract.pdf' },
      global: { stubs: { HelpIcon: true, MediaLinkDetail: true, ShareLinkDetail: true } },
    })
    await flushPromises()
    expect((w.get('[data-test="limit-uses"]').element as HTMLInputElement).checked).toBe(true)
    await w.get('[data-test="uses-budget"]').setValue(count)
    await w.get('input[placeholder^="name@example.com"]').setValue('a@example.com')
    await w.get('[data-test="create"]').trigger('click')
    await flushPromises()
    return create.mock.calls.length ? create.mock.calls[0][1].max_uses : 'not sent'
  }

  it('a limited link is never sent with max_uses 0', async () => {
    expect(await sendWith(0)).toBe('not sent')
  })

  for (const bad of [0, -1, -100, 1.5, 101, 1000, 2 ** 53]) {
    it(`a count of ${bad} shows a field error, disables Create and sends nothing`, async () => {
      const w = mount(ShareTab, {
        props: { resourceUid: 'n-1', isFolder: false, name: 'Contract.pdf' },
        global: { stubs: { HelpIcon: true, MediaLinkDetail: true, ShareLinkDetail: true } },
      })
      await flushPromises()
      await w.get('[data-test="uses-budget"]').setValue(bad)
      await w.get('input[placeholder^="name@example.com"]').setValue('a@example.com')
      expect(w.get('[data-test="uses-budget-error"]').text()).toMatch(/1 to 100/)
      expect(w.get('[data-test="create"]').attributes('disabled')).toBeDefined()
      await w.get('[data-test="create"]').trigger('click')
      await flushPromises()
      expect(create).not.toHaveBeenCalled()
    })
  }

  it('an empty count box blocks Create too', async () => {
    const w = mount(ShareTab, {
      props: { resourceUid: 'n-1', isFolder: false, name: 'Contract.pdf' },
      global: { stubs: { HelpIcon: true, MediaLinkDetail: true, ShareLinkDetail: true } },
    })
    await flushPromises()
    await w.get('[data-test="uses-budget"]').setValue('')
    await w.get('input[placeholder^="name@example.com"]').setValue('a@example.com')
    expect(w.find('[data-test="uses-budget-error"]').exists()).toBe(true)
    expect(w.get('[data-test="create"]').attributes('disabled')).toBeDefined()
  })

  it('the bounds are inclusive: 1 and 100 are sent as typed', async () => {
    expect(await sendWith(1)).toBe(1)
    create.mockClear()
    expect(await sendWith(100)).toBe(100)
  })

  it('unticked, the link is unlimited (max_uses 0) whatever the box holds', async () => {
    const w = mount(ShareTab, {
      props: { resourceUid: 'n-1', isFolder: false, name: 'Contract.pdf' },
      global: { stubs: { HelpIcon: true, MediaLinkDetail: true, ShareLinkDetail: true } },
    })
    await flushPromises()
    await w.get('[data-test="uses-budget"]').setValue(0)
    await w.get('[data-test="limit-uses"]').setValue(false)
    await w.get('input[placeholder^="name@example.com"]').setValue('a@example.com')
    expect(w.find('[data-test="uses-budget-error"]').exists()).toBe(false)
    await w.get('[data-test="create"]').trigger('click')
    await flushPromises()
    expect(create.mock.calls[0][1].max_uses).toBe(0)
  })

  it('(control) a count inside the documented range is sent as typed', async () => {
    expect(await sendWith(7)).toBe(7)
  })
})
