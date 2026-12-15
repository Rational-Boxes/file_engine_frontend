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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, ref } from 'vue'
import type { ChatHandlers } from '@/services/chatService'

const { sendMock, closeMock } = vi.hoisted(() => ({ sendMock: vi.fn(), closeMock: vi.fn() }))
let handlers: ChatHandlers = {}

vi.mock('@/services/chatService', () => ({
  ChatSession: vi.fn().mockImplementation((h: ChatHandlers) => {
    handlers = h
    return { send: sendMock, close: closeMock }
  }),
}))
const { open } = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock('@/stores/preview', () => ({ usePreviewStore: () => ({ open }) }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ user: 'me@example.com' }) }))
const { stat } = vi.hoisted(() => ({ stat: vi.fn() }))
vi.mock('@/services/fileService', () => ({ fileService: { stat } }))
const { listConvs, getConv, removeConv } = vi.hoisted(() => ({
  listConvs: vi.fn(),
  getConv: vi.fn(),
  removeConv: vi.fn(),
}))
vi.mock('@/services/conversationService', () => ({
  conversationService: { list: listConvs, get: getConv, remove: removeConv },
}))

const { listApps, getRun } = vi.hoisted(() => ({
  listApps: vi.fn(async () => []),
  getRun: vi.fn(),
}))
// A pass-through spy, so tests can count Markdown conversions.
const { mdSpy } = vi.hoisted(() => ({ mdSpy: vi.fn() }))
vi.mock('@/utils/markdown', async () => {
  const actual = await vi.importActual<typeof import('@/utils/markdown')>('@/utils/markdown')
  return {
    ...actual,
    renderMarkdown: (src: string, opts?: Parameters<typeof actual.renderMarkdown>[1]) => {
      mdSpy(src)
      return actual.renderMarkdown(src, opts)
    },
  }
})

vi.mock('@/services/headlessService', () => ({
  headlessService: { listApplications: listApps, getRun },
}))

import ChatView from '@/views/ChatView.vue'
import ShadowHtml from '@/components/ShadowHtml.vue'
import FolderScopeDialog from '@/components/FolderScopeDialog.vue'
import ReportTargetDialog from '@/components/ReportTargetDialog.vue'

const mountView = () => mount(ChatView, { global: { stubs: { AppNav: true, HelpIcon: true } } })

// Streamed tokens reach the transcript on a short timer (batched), not per token.
const streamTick = async () => {
  await new Promise((r) => setTimeout(r, 300))
  await flushPromises()
}

// Assistant answers render inside ShadowHtml's shadow root (style isolation), so
// they're not visible to w.text()/w.find() — reach into the shadow root instead.
type W = ReturnType<typeof mountView>
const shadowRoots = (w: W) =>
  w.findAllComponents(ShadowHtml).map((c) => (c.element as HTMLElement).shadowRoot).filter(Boolean) as ShadowRoot[]
const shadowText = (w: W) => shadowRoots(w).map((r) => r.textContent || '').join(' ')
const shadowHtml = (w: W) => shadowRoots(w).map((r) => r.innerHTML || '').join(' ')
const shadowHas = (w: W, sel: string) => shadowRoots(w).some((r) => !!r.querySelector(sel))

describe('ChatView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    handlers = {}
    stat.mockResolvedValue({ name: 'report.md' }) // citation name resolution
    listConvs.mockResolvedValue([])
    getConv.mockResolvedValue({ id: 'c1', title: 'old', messages: [] })
    removeConv.mockResolvedValue(true)
  })

  it('sends with history, streams the answer (stripping <think>), and shows citations', async () => {
    const w = mountView()
    await w.find('input').setValue('What were northern revenues?')
    await w.find('form').trigger('submit')
    expect(sendMock).toHaveBeenCalledWith('What were northern revenues?', { history: [], webSearch: false, scopeFolders: [] })

    handlers.onToken?.('<think>let me check the table</think>')
    handlers.onToken?.('Northern revenue reached **$175M**.')
    handlers.onCitations?.([{ fileUid: 'report.md', marker: 1 }])
    handlers.onDone?.()
    await flushPromises()

    expect(shadowText(w)).toContain('Northern revenue reached $175M.')
    expect(shadowText(w)).not.toContain('let me check the table') // <think> hidden
    expect(shadowHtml(w)).toContain('<strong>$175M</strong>') // Markdown -> HTML
    // citation chip shows the resolved file name (not the UUID)
    expect(w.find('.cite').text()).toContain('[1] report.md')
    // citation chip raises the preview overlay (no navigation, chat is preserved)
    await w.find('.cite').trigger('click')
    expect(open).toHaveBeenCalledWith('report.md')
    // input re-enabled after done
    expect((w.find('input').element as HTMLInputElement).disabled).toBe(false)
  })

  it('sends prior turns as history on a follow-up', async () => {
    const w = mountView()
    await w.find('input').setValue('first')
    await w.find('form').trigger('submit')
    handlers.onToken?.('answer one')
    handlers.onDone?.()
    await flushPromises()

    await w.find('input').setValue('second')
    await w.find('form').trigger('submit')
    expect(sendMock).toHaveBeenLastCalledWith('second', {
      history: [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'answer one' },
      ],
      webSearch: false,
      scopeFolders: [],
    })
  })

  it('sends the web_search flag when the Web toggle is on', async () => {
    const w = mountView()
    await w.find('.tb-toggle input').setValue(true)
    await w.find('.composer-input').setValue('latest news?')
    await w.find('form').trigger('submit')
    expect(sendMock).toHaveBeenCalledWith('latest news?', { history: [], webSearch: true, scopeFolders: [] })
  })

  it('shows a searching indicator and renders web citations as external links', async () => {
    const w = mountView()
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit')

    handlers.onToolCall?.('web_search', { query: 'q' })
    await flushPromises()
    expect(w.find('.searching').exists()).toBe(true)

    handlers.onToolResult?.('web_search')
    handlers.onToken?.('Per the web…')
    handlers.onCitations?.([
      { kind: 'doc', fileUid: 'report.md', marker: 1 },
      { kind: 'web', url: 'https://example.com/x', title: 'Example', marker: 2 },
    ])
    handlers.onDone?.()
    await flushPromises()

    expect(w.find('.searching').exists()).toBe(false)
    const link = w.find('a.cite-web')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('https://example.com/x')
    expect(link.attributes('target')).toBe('_blank')
    expect(link.text()).toContain('[2] example.com')
    // the document citation still renders as a preview button
    expect(w.find('button.cite').text()).toContain('[1] report.md')
  })

  it('shows an error and re-enables input on stream error', async () => {
    const w = mountView()
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit')
    handlers.onError?.('model unavailable')
    await flushPromises()
    expect(w.text()).toContain('model unavailable')
    expect((w.find('input').element as HTMLInputElement).disabled).toBe(false)
  })

  it('shows a working caret while the answer streams, then removes it on done', async () => {
    const w = mountView()
    await flushPromises()
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit')
    // before the first token: a standalone blinking caret + streaming bubble
    expect(w.find('.caret').exists()).toBe(true)
    expect(shadowHas(w, '.md.streaming')).toBe(true)

    handlers.onToken?.('partial')
    await streamTick()
    // text is visible now → standalone caret gone, trailing caret via class
    expect(w.find('.caret').exists()).toBe(false)
    expect(shadowHas(w, '.md.streaming')).toBe(true)

    handlers.onDone?.()
    await flushPromises()
    expect(shadowHas(w, '.md.streaming')).toBe(false)
    expect(w.find('.caret').exists()).toBe(false)
  })

  it('clears the working caret on a stream error', async () => {
    const w = mountView()
    await flushPromises()
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit')
    expect(w.find('.caret').exists()).toBe(true)
    handlers.onError?.('boom')
    await flushPromises()
    expect(w.find('.caret').exists()).toBe(false)
    expect(w.find('.md.streaming').exists()).toBe(false)
  })

  // Give the messages container measurable scroll geometry (jsdom reports 0s).
  function sizeMessages(w: ReturnType<typeof mountView>, scrollHeight = 500, clientHeight = 200) {
    const el = w.find('.messages').element as HTMLElement
    Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true })
    Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
    return el
  }

  it('auto-scrolls to the bottom as the answer streams in', async () => {
    const w = mountView()
    await flushPromises()
    const el = sizeMessages(w)
    el.scrollTop = 0
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit') // sending re-pins to the bottom
    await flushPromises()
    expect(el.scrollTop).toBe(500)

    el.scrollTop = 0 // pretend layout shifted; streaming should re-pin
    handlers.onToken?.('streaming answer text')
    await streamTick()
    expect(el.scrollTop).toBe(500)
  })

  it('does not yank the view down while the user has scrolled up to read history', async () => {
    const w = mountView()
    await flushPromises()
    const el = sizeMessages(w)
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit')
    await flushPromises()

    // user scrolls up to read earlier messages (far from the bottom)
    el.scrollTop = 10
    await el.dispatchEvent(new Event('scroll'))
    handlers.onToken?.('a long streamed answer that would otherwise scroll')
    await streamTick()
    expect(el.scrollTop).toBe(10) // stayed where the user left it
  })

  it('lists saved conversations and resumes one on click', async () => {
    listConvs.mockResolvedValue([{ id: 'c1', title: 'Northern revenues', updatedAt: 't' }])
    getConv.mockResolvedValue({
      id: 'c1',
      title: 'Northern revenues',
      messages: [
        { role: 'user', content: 'hi there', citations: [] },
        { role: 'assistant', content: 'hello back', citations: [{ fileUid: 'report.md', marker: 1 }] },
      ],
    })
    const w = mountView()
    await flushPromises()
    expect(w.find('.conv-open').text()).toContain('Northern revenues')

    await w.find('.conv-open').trigger('click')
    await flushPromises()
    expect(getConv).toHaveBeenCalledWith('c1')
    expect(w.text()).toContain('hi there') // user message (light DOM)
    expect(shadowText(w)).toContain('hello back') // assistant answer (shadow root)
    // resumed assistant citation renders
    expect(w.find('.cite').text()).toContain('[1] report.md')
  })

  it('rebuilds the "Open report" preview link when resuming a chat with a saved report', async () => {
    listConvs.mockResolvedValue([{ id: 'c2', title: 'Report chat', updatedAt: 't' }])
    getConv.mockResolvedValue({
      id: 'c2',
      title: 'Report chat',
      messages: [
        { role: 'user', content: 'make a report', citations: [] },
        {
          role: 'assistant',
          content:
            'Done.\n\n✅ Saved the report to /Reports/q3.html (file abc-123). A PDF preview is being generated.\n',
          citations: [],
        },
      ],
    })
    const w = mountView()
    await flushPromises()
    await w.find('.conv-open').trigger('click')
    await flushPromises()
    const btn = w.find('.open-report')
    expect(btn.exists()).toBe(true) // link rebuilt from the persisted confirmation
    await btn.trigger('click')
    expect(open).toHaveBeenCalledWith('abc-123', 'q3.html') // opens the preview window
  })

  it('applies a folder scope and sends scope_folders on the next message', async () => {
    const w = mountView()
    await flushPromises()
    // The scope tool applies a folder selection (the dialog itself is exercised in
    // its own unit; here we assert ChatView threads the choice into the send).
    const scope = [
      { uid: 'fa', path: '/A' },
      { uid: 'fb', path: '/B' },
    ]
    w.findComponent(FolderScopeDialog).vm.$emit('apply', scope)
    await flushPromises()
    sendMock.mockClear()
    await w.find('input').setValue('scoped question')
    await w.find('form').trigger('submit')
    const [, opts] = sendMock.mock.calls.at(-1)!
    expect(opts.scopeFolders).toEqual(scope)
  })

  it('restores the saved folder scope when resuming a conversation', async () => {
    listConvs.mockResolvedValue([{ id: 'c3', title: 'Scoped chat', updatedAt: 't' }])
    getConv.mockResolvedValue({
      id: 'c3',
      title: 'Scoped chat',
      scope: [{ uid: 'fa', path: '/Projects/Acme' }],
      messages: [{ role: 'user', content: 'hi', citations: [] }],
    })
    const w = mountView()
    await flushPromises()
    await w.find('.conv-open').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('/Projects/Acme') // the scope chip is restored
    // …and the next message carries the restored scope.
    sendMock.mockClear()
    await w.find('input').setValue('follow up')
    await w.find('form').trigger('submit')
    const [, opts] = sendMock.mock.calls.at(-1)!
    expect(opts.scopeFolders).toEqual([{ uid: 'fa', path: '/Projects/Acme' }])
  })

  it('sends the adopted conversation_id on a follow-up after the server assigns it', async () => {
    const w = mountView()
    await flushPromises()
    await w.find('input').setValue('first')
    await w.find('form').trigger('submit')
    handlers.onConversation?.('srv-123') // server persists + assigns id
    handlers.onToken?.('answer')
    handlers.onDone?.()
    await flushPromises()

    await w.find('input').setValue('second')
    await w.find('form').trigger('submit')
    expect(sendMock).toHaveBeenLastCalledWith('second', {
      history: [
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'answer' },
      ],
      webSearch: false,
      scopeFolders: [],
      conversationId: 'srv-123',
    })
  })

  it('deletes a conversation and clears the transcript when it was active', async () => {
    listConvs.mockResolvedValue([{ id: 'c1', title: 'Chat', updatedAt: 't' }])
    getConv.mockResolvedValue({
      id: 'c1',
      title: 'Chat',
      messages: [{ role: 'user', content: 'loaded message', citations: [] }],
    })
    const w = mountView()
    await flushPromises()
    await w.find('.conv-open').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('loaded message')

    listConvs.mockResolvedValue([]) // gone after delete
    await w.find('.conv-del').trigger('click')
    await flushPromises()
    expect(removeConv).toHaveBeenCalledWith('c1')
    expect(w.text()).not.toContain('loaded message')
  })

  it('"New chat" clears the transcript and drops the conversation id', async () => {
    const w = mountView()
    await flushPromises()
    await w.find('input').setValue('hello')
    await w.find('form').trigger('submit')
    handlers.onConversation?.('srv-9')
    handlers.onToken?.('hi')
    handlers.onDone?.()
    await flushPromises()
    expect(w.text()).toContain('hello')

    await w.find('.new-chat').trigger('click')
    await flushPromises()
    expect(w.text()).not.toContain('hello')

    // next send carries no conversation_id (fresh chat)
    await w.find('input').setValue('brand new')
    await w.find('form').trigger('submit')
    expect(sendMock).toHaveBeenLastCalledWith('brand new', { history: [], webSearch: false, scopeFolders: [] })
  })
})


// Headless runs (desktop applications) open read-only IN PLACE of the chat and
// never among the chat history; the composer is gone while one is shown.
describe('ChatView — headless runs', () => {
  beforeEach(() => {
    listConvs.mockResolvedValue([{ id: 'c1', title: 'My chat', updatedAt: '' }])
    listApps.mockResolvedValue([{ clientKeyId: 'fesk_a', label: 'Reviera laptop', runCount: 1,
      lastRun: '', runs: [{ id: 'r1', title: 'Extract from folder' }], usage: null }])
    getRun.mockResolvedValue({ id: 'r1', title: 'Extract from folder', clientLabel: 'Reviera laptop',
      createdAt: '', request: { kind: 'research', message: 'Q?' }, summary: null,
      answer: 'A.', results: [] })
  })

  it('lists runs apart from chats and shows one read-only instead of the chat', async () => {
    const w = mountView()
    await flushPromises()
    expect(w.findAll('.conv').map((c) => c.text())).toEqual(['My chat ×'])
    expect(w.find('.apps .app-name').text()).toBe('Reviera laptop')
    await w.find('.run-open').trigger('click')
    await flushPromises()
    expect(getRun).toHaveBeenCalledWith('r1')
    expect(w.find('.run .answer').text()).toBe('A.')
    expect(w.find('.composer').exists()).toBe(false)
    await w.find('.run .back').trigger('click')
    expect(w.find('.run').exists()).toBe(false)
    expect(w.find('.composer').exists()).toBe(true)
  })

  // ── streaming cost: batched, memoised, suspended while hidden ──────────────
  // A render per token, each converting every message, froze the whole SPA on
  // a long answer — and kept doing so from <KeepAlive> after the user left.

  it('batches a burst of tokens into one conversion, not one per token', async () => {
    const w = mountView()
    await flushPromises()
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit')
    await flushPromises()
    mdSpy.mockClear()
    // Each WebSocket message is its own task — Vue's same-tick batching does
    // not merge them, so deliver them that way.
    for (let i = 0; i < 100; i++) {
      handlers.onToken?.(`w${i} `)
      await new Promise((r) => setTimeout(r, 0))
    }
    await streamTick()
    expect(shadowText(w)).toContain('w99')
    expect(mdSpy.mock.calls.length).toBeLessThanOrEqual(15)
  })

  it('does not re-convert finished messages while a new answer streams', async () => {
    const w = mountView()
    await flushPromises()
    await w.find('input').setValue('first')
    await w.find('form').trigger('submit')
    handlers.onToken?.('FIRST-ANSWER body')
    handlers.onDone?.()
    await flushPromises()
    await w.find('input').setValue('second')
    await w.find('form').trigger('submit')
    await flushPromises()
    mdSpy.mockClear()
    for (let i = 0; i < 3; i++) {
      handlers.onToken?.(`part${i} `)
      await streamTick()
    }
    expect(shadowText(w)).toContain('part2')
    expect(mdSpy.mock.calls.some(([src]) => String(src).includes('FIRST-ANSWER'))).toBe(false)
  })

  it('finishes the answer whole on done, without waiting for the next flush', async () => {
    const w = mountView()
    await flushPromises()
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit')
    handlers.onToken?.('the whole ')
    handlers.onToken?.('answer')
    handlers.onDone?.()
    await flushPromises()
    expect(shadowText(w)).toContain('the whole answer')
  })

  describe('inside <KeepAlive> (how the app mounts it)', () => {
    function mountKept() {
      const showChat = ref(true)
      const Other = defineComponent({ name: 'FilesStandIn', render: () => h('div', 'files view') })
      const Host = defineComponent({
        setup: () => () => h(KeepAlive, null, [showChat.value ? h(ChatView) : h(Other)]),
      })
      const w = mount(Host, { global: { stubs: { AppNav: true, HelpIcon: true } } })
      return { w, showChat }
    }

    it('stops redrawing while hidden, and shows everything that arrived on return', async () => {
      const { w, showChat } = mountKept()
      await flushPromises()
      await w.find('input').setValue('q')
      await w.find('form').trigger('submit')
      handlers.onToken?.('before ')
      await streamTick()
      expect(shadowText(w)).toContain('before')

      showChat.value = false // the user switches to Files
      await flushPromises()
      mdSpy.mockClear()
      for (let i = 0; i < 200; i++) handlers.onToken?.(`away${i} `)
      await streamTick()
      await streamTick()
      // The stream is still being received, but nothing is converted or drawn.
      expect(mdSpy).not.toHaveBeenCalled()
      expect(closeMock).not.toHaveBeenCalled()

      showChat.value = true // back to the research chat
      await flushPromises()
      expect(shadowText(w)).toContain('away199')
      expect(mdSpy.mock.calls.length).toBeLessThanOrEqual(2)

      handlers.onToken?.('after')
      await streamTick()
      expect(shadowText(w)).toContain('away199 after')
    })

    it('an answer that finishes while hidden is complete on return', async () => {
      const { w, showChat } = mountKept()
      await flushPromises()
      await w.find('input').setValue('q')
      await w.find('form').trigger('submit')
      showChat.value = false
      await flushPromises()
      handlers.onToken?.('done while ')
      handlers.onToken?.('away')
      handlers.onDone?.()
      await flushPromises()
      showChat.value = true
      await flushPromises()
      expect(shadowText(w)).toContain('done while away')
      expect(shadowHas(w, '.md.streaming')).toBe(false)
      expect((w.find('form button[type=submit]').element as HTMLButtonElement).disabled).toBe(true) // empty input
      await w.find('input').setValue('next')
      expect((w.find('form button[type=submit]').element as HTMLButtonElement).disabled).toBe(false) // not busy
    })
  })
})

// Per-chat conveniences: the Web search toggle and the last report folder come
// back with the chat, and returning to the view lands on the latest message.
describe('ChatView — remembered per chat', () => {
  const trail = [{ uid: 'p', name: 'Projects' }, { uid: 't', name: 'Tower' }]

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    handlers = {}
    stat.mockResolvedValue({ name: 'x' })
    listConvs.mockResolvedValue([
      { id: 'cA', title: 'Chat A', updatedAt: 't' },
      { id: 'cB', title: 'Chat B', updatedAt: 't' },
    ])
    getConv.mockImplementation(async (id: string) => ({ id, title: id, messages: [], scope: [] }))
  })

  const openChat = async (w: ReturnType<typeof mountView>, title: string) => {
    await w.findAll('.conv-open').find((b) => b.text() === title)!.trigger('click')
    await flushPromises()
  }
  const webBox = (w: ReturnType<typeof mountView>) => w.find('input[aria-label="Web search"]')

  it('restores the Web search toggle when a chat is reopened', async () => {
    const w = mountView()
    await flushPromises()
    await openChat(w, 'Chat A')
    await webBox(w).setValue(true)
    await openChat(w, 'Chat B')
    expect((webBox(w).element as HTMLInputElement).checked).toBe(false)
    await openChat(w, 'Chat A')
    expect((webBox(w).element as HTMLInputElement).checked).toBe(true)
    // …and it is what the next message sends.
    await w.find('input').setValue('q')
    await w.find('form').trigger('submit')
    expect(sendMock.mock.calls.at(-1)![1]).toMatchObject({ webSearch: true, conversationId: 'cA' })
  })

  it('remembers a new chat\'s Web search once the server names the chat', async () => {
    const w = mountView()
    await flushPromises()
    await webBox(w).setValue(true)
    await w.find('input').setValue('first question')
    await w.find('form').trigger('submit')
    handlers.onConversation?.('cNew')
    handlers.onDone?.()
    await flushPromises()
    await openChat(w, 'Chat B')
    expect((webBox(w).element as HTMLInputElement).checked).toBe(false)
    listConvs.mockResolvedValue([{ id: 'cNew', title: 'New', updatedAt: 't' }, { id: 'cB', title: 'Chat B', updatedAt: 't' }])
    await w.vm.$nextTick()
    getConv.mockImplementation(async (id: string) => ({ id, title: id, messages: [], scope: [] }))
    handlers.onDone?.() // refreshes the list
    await flushPromises()
    await openChat(w, 'New')
    expect((webBox(w).element as HTMLInputElement).checked).toBe(true)
  })

  it('opens the report dialog where this chat last saved a report', async () => {
    const w = mountView()
    await flushPromises()
    await openChat(w, 'Chat A')
    const dialog = () => w.findComponent(ReportTargetDialog)
    expect(dialog().props('startTrail')).toEqual([])

    dialog().vm.$emit('select', { folderUid: 't', folderPath: '/Projects/Tower', filename: 'r1', trail })
    await flushPromises()
    expect(sendMock.mock.calls.at(-1)![1].reportTarget).toEqual(
      { folderUid: 't', folderPath: '/Projects/Tower', filename: 'r1' }) // the trail is not sent
    expect(dialog().props('startTrail')).toEqual(trail)
    handlers.onDone?.()
    await flushPromises()

    // Another chat starts from Home; coming back to this one restores the folder.
    await openChat(w, 'Chat B')
    expect(dialog().props('startTrail')).toEqual([])
    await openChat(w, 'Chat A')
    expect(dialog().props('startTrail')).toEqual(trail)
  })

  it('a new chat starts its reports from Home', async () => {
    const w = mountView()
    await flushPromises()
    await openChat(w, 'Chat A')
    w.findComponent(ReportTargetDialog).vm.$emit('select', { folderUid: 't', folderPath: '/Projects/Tower', filename: 'r1', trail })
    handlers.onDone?.()
    await flushPromises()
    await w.find('.new-chat').trigger('click')
    expect(w.findComponent(ReportTargetDialog).props('startTrail')).toEqual([])
  })

  it('scrolls to the latest message on returning to the chat, even if scrolled up before', async () => {
    const showChat = ref(true)
    const Other = defineComponent({ name: 'FilesStandIn', render: () => h('div', 'files view') })
    const Host = defineComponent({
      setup: () => () => h(KeepAlive, null, [showChat.value ? h(ChatView) : h(Other)]),
    })
    const w = mount(Host, { global: { stubs: { AppNav: true, HelpIcon: true } } })
    await flushPromises()
    const el = w.find('.messages').element as HTMLElement
    Object.defineProperty(el, 'scrollHeight', { value: 900, configurable: true })
    Object.defineProperty(el, 'clientHeight', { value: 200, configurable: true })
    el.scrollTop = 10 // reading history, far from the bottom
    await w.find('.messages').trigger('scroll')

    showChat.value = false
    await flushPromises()
    el.scrollTop = 0 // re-attaching resets the list's scroll position
    showChat.value = true
    await flushPromises()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    expect(el.scrollTop).toBe(900)
  })
})
