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

// Several sign-off links on a media link: add, remove, validate, send in order.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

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

const CAPS = { enabled: true, media: { available: true, open_mode: true, playback_tracking: true,
                                      max_bytes: 4 * 2 ** 30, default_max_bytes: 50 * 2 ** 30 } }

function mountTab(name = 'Intro.mp4') {
  return mount(ShareTab, {
    props: { resourceUid: 'vid-1', isFolder: false, name },
    global: { stubs: { HelpIcon: true, MediaLinkDetail: true, ShareLinkDetail: true } },
  })
}

async function chooseWatch(w: ReturnType<typeof mountTab>) {
  await w.get('[data-test="kind"]').setValue(String(ShareKind.MEDIA))
  await flushPromises()
}

beforeEach(() => {
  for (const f of [create, listForNode, revoke, capabilities, state]) f.mockReset()
  features.media = true
  listForNode.mockResolvedValue([])
  capabilities.mockResolvedValue(CAPS)
  state.mockResolvedValue({ file_uid: 'vid-1', source_version: 'v1', mime: 'video/mp4',
                            jobs: [], renditions: [] })
})


const FILLED = { link_uid: 'L1', kind: 3, url: 'https://a/s/L1.s',
                 expires_at: '2026-10-11T00:00:00Z', secret_shown_once: true }

async function mediaForm() {
  create.mockResolvedValue(FILLED)
  const w = mountTab()
  await flushPromises()
  await chooseWatch(w)
  await w.get('[data-test="modes"] input[value="claimed"]').setValue(true)
  return w
}

async function fill(w: ReturnType<typeof mountTab>, i: number, title: string, url: string) {
  await w.findAll('[data-test="follow-link-title"]')[i].setValue(title)
  await w.findAll('[data-test="follow-link-url"]')[i].setValue(url)
}

describe('ShareTab — several links with a video', () => {
  it('adds rows and sends the filled ones in order', async () => {
    const w = await mediaForm()
    await fill(w, 0, 'Report', 'https://example.com/report')
    await w.get('[data-test="follow-link-add"]').trigger('click')
    await w.get('[data-test="follow-link-add"]').trigger('click')
    expect(w.findAll('[data-test="follow-link-row"]')).toHaveLength(3)
    await fill(w, 2, '', 'https://example.org/book')                 // row 2 left blank
    await w.get('[data-test="create"]').trigger('click')
    await flushPromises()
    const body = create.mock.calls[0][1]
    expect(body.follow_links).toEqual([
      { url: 'https://example.com/report', title: 'Report' },
      { url: 'https://example.org/book' }])
    expect(body).not.toHaveProperty('follow_link_url')
  })

  it('stops offering another row at the limit', async () => {
    const w = await mediaForm()
    for (let i = 1; i < 5; i++) await w.get('[data-test="follow-link-add"]').trigger('click')
    expect(w.findAll('[data-test="follow-link-row"]')).toHaveLength(5)
    expect(w.find('[data-test="follow-link-add"]').exists()).toBe(false)
  })

  it('removes a row, and a bad address in any row blocks creation', async () => {
    const w = await mediaForm()
    expect(w.find('[data-test="follow-link-remove"]').exists()).toBe(false)   // one row: nothing to remove
    await w.get('[data-test="follow-link-add"]').trigger('click')
    await fill(w, 0, 'Good', 'https://example.com/ok')
    await fill(w, 1, 'Bad', 'javascript:alert(1)')
    expect(w.findAll('[data-test="follow-link-error"]')).toHaveLength(1)
    expect(w.get('[data-test="create"]').attributes('disabled')).toBeDefined()
    await w.findAll('[data-test="follow-link-remove"]')[1].trigger('click')
    expect(w.findAll('[data-test="follow-link-row"]')).toHaveLength(1)
    expect(w.get('[data-test="create"]').attributes('disabled')).toBeUndefined()
  })
})
