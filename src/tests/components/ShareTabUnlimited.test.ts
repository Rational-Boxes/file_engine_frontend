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

// "Limit downloads": unticked, a download link is sent with max_uses 0
// (unlimited) and the count box is disabled. A drop box has no such choice.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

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

import ShareTab from '@/components/ShareTab.vue'
import { ShareKind } from '@/services/shareService'

const ADDRESS = 'input[placeholder^="name@example.com"]'
const LIMIT = '[data-test="limit-uses"]'
const BUDGET = '[data-test="uses-budget"]'

function mountTab(isFolder = false) {
  return mount(ShareTab, {
    props: { resourceUid: 'n-1', isFolder, name: isFolder ? 'Plans' : 'Contract.pdf' },
    global: { stubs: { HelpIcon: true, MediaLinkDetail: true, ShareLinkDetail: true } },
  })
}

async function submit(w: ReturnType<typeof mountTab>) {
  await w.get(ADDRESS).setValue('a@example.com')
  await w.get('[data-test="create"]').trigger('click')
  await flushPromises()
  return create.mock.calls[0][1]
}

beforeEach(() => {
  for (const f of [create, listForNode, revoke, capabilities]) f.mockReset()
  listForNode.mockResolvedValue([])
  capabilities.mockResolvedValue({ enabled: true })
  create.mockResolvedValue({ link_uid: 'l1', kind: ShareKind.FILE, url: 'https://x/s/l1.s',
                             expires_at: new Date().toISOString() })
})

describe('ShareTab — Limit downloads', () => {
  it('is ticked by default and sends the chosen count', async () => {
    const w = mountTab()
    await flushPromises()
    expect((w.get(LIMIT).element as HTMLInputElement).checked).toBe(true)
    expect(w.get(BUDGET).attributes('disabled')).toBeUndefined()
    await w.get(BUDGET).setValue(3)
    expect((await submit(w)).max_uses).toBe(3)
  })

  it('unticked: the count is disabled and the link is unlimited (max_uses 0)', async () => {
    const w = mountTab()
    await flushPromises()
    await w.get(LIMIT).setValue(false)
    expect(w.get(BUDGET).attributes('disabled')).toBeDefined()
    expect((await submit(w)).max_uses).toBe(0)
  })

  it('applies to a folder download link too', async () => {
    const w = mountTab(true)
    await flushPromises()
    await w.get(LIMIT).setValue(false)
    const body = await submit(w)
    expect(body.kind).toBe(ShareKind.FOLDER)
    expect(body.max_uses).toBe(0)
  })

  it('a drop box has no unlimited choice and keeps its file budget', async () => {
    const w = mountTab(true)
    await flushPromises()
    await w.get('select').setValue(String(ShareKind.UPLOAD))
    await flushPromises()
    expect(w.find(LIMIT).exists()).toBe(false)
    expect(w.get(BUDGET).attributes('disabled')).toBeUndefined()
    const body = await submit(w)
    expect(body.max_files).toBeGreaterThan(0)
    expect(body.max_uses).toBeGreaterThan(0)
  })
})
