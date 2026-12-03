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

// Reopening an existing share: the URL, email HTML and embed code again
// (reveal), or a new address for a link minted before secrets were kept
// (reissue).

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

const { create, listForNode, revoke, capabilities, reveal, reissue, state } = vi.hoisted(() => ({
  create: vi.fn(), listForNode: vi.fn(), revoke: vi.fn(), capabilities: vi.fn(),
  reveal: vi.fn(), reissue: vi.fn(), state: vi.fn(),
}))

vi.mock('@/services/shareService', async () => {
  const actual = await vi.importActual<object>('@/services/shareService')
  const svc = { create, listForNode, revoke, capabilities, reveal, reissue }
  return { ...actual, shareService: svc, default: svc }
})
vi.mock('@/services/mediaService', async () => {
  const actual = await vi.importActual<object>('@/services/mediaService')
  return { ...actual, mediaService: { state }, default: { state } }
})
vi.mock('@/composables/useCapabilities', () => ({
  useCapabilities: () => ({ features: reactive({ media: true }), ready: { value: true } }),
}))

import ShareTab from '@/components/ShareTab.vue'
import { ShareKind } from '@/services/shareService'

const CAPS = {
  enabled: true, links: { reveal: true, reissue: true },
  media: { available: true, open_mode: true, playback_tracking: true,
           max_bytes: 4 * 2 ** 30, default_max_bytes: 50 * 2 ** 30 },
}
const MEDIA = 'https://default-media.example.com'
const LINK = {
  link_uid: 'L1', kind: ShareKind.MEDIA, resource_uid: 'vid-1', status: 'active',
  access_mode: 'open', display_name: 'Intro', expires_at: null, max_uses: 0, uses_consumed: 0,
  allowed_embed_origins: ['*'],
}
const REVEALED = {
  ...LINK, url: 'https://default.example.com/s/L1.sekret',
  media_url: `${MEDIA}/media/v1/L1?k=sekret`, secret_shown_once: false, revealable: true,
}

const ConfirmModal = {
  props: ['open', 'title', 'message'],
  emits: ['confirm', 'cancel'],
  template: `<div v-if="open" data-test="modal"><p class="msg">{{ message }}</p>
             <button data-test="ok" @click="$emit('confirm')">ok</button></div>`,
}

function mountTab() {
  return mount(ShareTab, {
    props: { resourceUid: 'vid-1', isFolder: false, name: 'Intro.mp4' },
    global: { stubs: { HelpIcon: true, MediaLinkDetail: true, ShareLinkDetail: true, ConfirmModal } },
  })
}

beforeEach(() => {
  for (const f of [create, listForNode, revoke, capabilities, reveal, reissue, state]) f.mockReset()
  capabilities.mockResolvedValue(CAPS)
  listForNode.mockResolvedValue([LINK])
  state.mockResolvedValue(null)
})

describe('reopening a share', () => {
  it('shows the same URL, email HTML and embed code again', async () => {
    reveal.mockResolvedValue(REVEALED)
    const w = mountTab()
    await flushPromises()
    await w.get('[data-test="reopen"]').trigger('click')
    await flushPromises()

    expect(reveal).toHaveBeenCalledWith('L1')
    const panel = w.get('[data-test="created-panel"]')
    expect(panel.text()).toContain('anything you already sent still works')
    expect(panel.text()).not.toContain('only time this link is shown')
    expect((panel.get('input').element as HTMLInputElement).value).toBe(REVEALED.url)
    const embed = (w.get('[data-test="embed-snippets"] textarea').element as HTMLTextAreaElement).value
    expect(embed).toContain(`src="${REVEALED.media_url}"`)
    const email = (w.get('[data-test="email-snippet"] textarea').element as HTMLTextAreaElement).value
    expect(email).toContain(`/media/v1/L1/poster?k=sekret`)
  })

  it('offers a new address for a link minted before secrets were kept', async () => {
    reveal.mockRejectedValue({ response: { status: 409, data: { detail: { error: 'not_recoverable' } } } })
    reissue.mockResolvedValue({ ...REVEALED, url: 'https://default.example.com/s/L1.fresh', reissued: true })
    const w = mountTab()
    await flushPromises()
    await w.get('[data-test="reopen"]').trigger('click')
    await flushPromises()

    // Nothing rotates until the creator confirms, having been told what breaks.
    expect(reissue).not.toHaveBeenCalled()
    expect(w.get('[data-test="modal"] .msg').text()).toContain('stops working immediately')
    await w.get('[data-test="ok"]').trigger('click')
    await flushPromises()

    expect(reissue).toHaveBeenCalledWith('L1')
    expect(w.get('[data-test="reissued-note"]').text()).toContain('old one no longer works')
    expect((w.get('[data-test="created-panel"] input').element as HTMLInputElement).value)
      .toBe('https://default.example.com/s/L1.fresh')
  })

  it('is not offered on a dead link or by a service that cannot reopen', async () => {
    listForNode.mockResolvedValue([{ ...LINK, status: 'revoked' }])
    let w = mountTab()
    await flushPromises()
    expect(w.find('[data-test="reopen"]').exists()).toBe(false)

    listForNode.mockResolvedValue([LINK])
    capabilities.mockResolvedValue({ ...CAPS, links: undefined })
    w = mountTab()
    await flushPromises()
    expect(w.find('[data-test="reopen"]').exists()).toBe(false)
  })

  it('a newly created link says it can be shown again', async () => {
    listForNode.mockResolvedValue([])
    create.mockResolvedValue({ ...REVEALED, kind: ShareKind.FILE, access_mode: 'verified' })
    const w = mountTab()
    await flushPromises()
    await w.get('input[type="text"]').setValue('a@example.com')
    const btn = w.findAll('button').find((b) => /create/i.test(b.text()))
    await btn!.trigger('click')
    await flushPromises()
    expect(w.get('[data-test="revealable-note"]').text()).toContain('show this link and its code again')
  })
})
