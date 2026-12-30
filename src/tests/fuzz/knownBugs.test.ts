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

// Product bugs found by the 2026-12-30 fuzzing pass, pinned as STRICT expected
// failures (`it.fails`): each passes only while the bug is present, so a fix
// turns it red and the marker must then be removed. Source is deliberately not
// changed on this branch. Details: TESTING_REPORT.md, "Product bugs found".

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

describe('KNOWN BUG B1: formatSize has no unit past TB', () => {
  // units = B..TB, and the index is never clamped: 1 PB renders "1.0 undefined",
  // and float rounding already reaches index 5 at 1024^5 - 1.
  it.fails('names a unit for sizes of a petabyte and more', () => {
    for (const b of [1024 ** 5 - 1, 1024 ** 5, 2 ** 63, 2 ** 64]) {
      expect(formatSize(b)).not.toMatch(/undefined|NaN/)
    }
  })
})

describe('KNOWN BUG B2: safeRedirect lets a backslash / tab form of //host through', () => {
  // The guard rejects "//host" but not "/\\host" or "/\t/host", which the WHATWG
  // URL parser (every browser) resolves to https://host/. Today every caller hands
  // the result to vue-router, which prefixes the current origin, so it lands on
  // the in-app NotFound page (checked in jsdom) — but the documented contract is
  // "never a protocol-relative URL", and one window.location caller would make it
  // an open redirect.
  it.fails('never returns a path that resolves to another origin', () => {
    const origin = 'https://acme.example.com'
    for (const raw of ['/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/\\/evil.example']) {
      expect(new URL(safeRedirect(raw), origin).origin).toBe(origin)
    }
  })
})

describe('KNOWN BUG B3: a corrupt stored token crashes instead of reading as signed out', () => {
  // getTokens() JSON.parses fileengine_auth with no try. The auth store's
  // state() calls it, so the SPA cannot even create its auth store until the
  // value is cleared by hand.
  it.fails('getAccessToken() on unparseable storage is null, not a throw', () => {
    tokenStorage.clearTokens()                    // drop the in-memory copy
    window.localStorage.setItem('fileengine_auth', '{"accessToken":')
    expect(tokenStorage.getAccessToken()).toBeNull()
  })

  it.fails('the auth store can still be created', () => {
    tokenStorage.clearTokens()
    window.localStorage.setItem('fileengine_auth', '{')
    setActivePinia(createPinia())
    expect(useAuthStore().isAuthenticated).toBe(false)
  })
})

describe('KNOWN BUG B4: a malformed fe_last_tenant cookie throws', () => {
  // readCookie() decodeURIComponent()s the value outside readEntries' try. The
  // cookie is scoped to the PARENT domain, so any sibling subdomain can set it.
  it.fails('a bad percent-escape reads as "nothing remembered"', () => {
    document.cookie = 'fe_last_tenant=%E0%A4%A; Path=/'
    expect(getLastTenantFor('alice@example.com')).toBeNull()
  })
})

describe('KNOWN BUG B5: "Limit downloads" with a count of 0 creates an UNLIMITED link', () => {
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

  it.fails('a limited link is never sent with max_uses 0', async () => {
    const sent = await sendWith(0)
    if (sent !== 'not sent') expect(sent).toBeGreaterThanOrEqual(1)   // today: 0, i.e. unlimited
  })

  it('(control) a count inside the documented range is sent as typed', async () => {
    expect(await sendWith(7)).toBe(7)
  })
})
