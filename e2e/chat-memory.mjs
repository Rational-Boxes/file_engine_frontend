#!/usr/bin/env node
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

/**
 * End-to-end: what the research chat remembers per chat, in real browsers.
 *
 *   web search — toggled on in one chat, off in another; reopening each brings
 *                its own setting back.
 *   report     — "Generate report" saved into a folder; the dialog reopens there
 *                for the same chat, at Home for another chat, and there again
 *                on coming back.
 *   scroll     — scrolled up in a long chat, switched to Files and back: the view
 *                is at the latest message (re-attaching resets scroll in a real
 *                browser, which jsdom does not reproduce).
 *
 * The chat socket and the conversation list are mocked (no model needed); folders
 * are real, created through the bridge and removed afterwards.
 *
 *   FE_PASS=… node e2e/chat-memory.mjs
 * Env: FE_PASS (required); APP_URL, BRIDGE_URL, FE_USER, FE_TENANT, MAILHOG_URL,
 * BROWSERS (default "chromium,firefox").
 */
import { chromium, firefox } from 'playwright-core'

const APP = process.env.APP_URL || 'http://localhost:3000'
const BRIDGE = process.env.BRIDGE_URL || 'http://localhost:8090'
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025'
const USER = process.env.FE_USER || 'testuser@rationalboxes.com'
const PASS = process.env.FE_PASS
const TENANT = process.env.FE_TENANT || 'default'
const BROWSERS = (process.env.BROWSERS || 'chromium,firefox').split(',').map((s) => s.trim()).filter(Boolean)
const ROOT = '00000000-0000-0000-0000-000000000000'
if (!PASS) { console.error('FE_PASS is required.'); process.exit(1) }

let passed = 0
let failed = 0
const assert = (c, m, extra = '') => {
  if (c) { passed++; console.log('  ✓', m) } else { failed++; console.error('  ✗', m, extra) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const json = async (r) => { const t = await r.text(); try { return JSON.parse(t) } catch { return t } }
let token = ''
let expiresIn = 3600
const H = (x = {}) => ({ Authorization: `Bearer ${token}`, 'X-Tenant': TENANT, ...x })

async function mailhogCode() {
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    const raw = (await json(await fetch(`${MAILHOG}/api/v2/messages`)))?.items?.[0]?.Content?.Body || ''
    const code = (raw.replace(/=\r?\n/g, '').match(/\b(\d{6})\b/) || [])[1]
    if (code) return code
  }
  return ''
}

async function login() {
  const basic = Buffer.from(`${USER}:${PASS}`).toString('base64')
  const first = await json(await fetch(`${BRIDGE}/v1/auth/token`, { method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'X-Tenant': TENANT } }))
  if (first?.token) { expiresIn = first.expires_in || expiresIn; return first.token }
  const J = { 'Content-Type': 'application/json' }
  await fetch(`${MAILHOG}/api/v1/messages`, { method: 'DELETE' }).catch(() => {})
  await fetch(`${BRIDGE}/v1/auth/2fa`, { method: 'POST', headers: J,
    body: JSON.stringify({ mfa_token: first.mfa_token, action: 'send', method: 'email' }) })
  const code = await mailhogCode()
  const done = await json(await fetch(`${BRIDGE}/v1/auth/2fa`, { method: 'POST', headers: J,
    body: JSON.stringify({ mfa_token: first.mfa_token, method: 'email', code }) }))
  expiresIn = done.expires_in || expiresIn
  return done.token
}

/** Forty longish turns, so the chat scrolls. */
const longChat = (id) => ({
  id, title: id, scope: [],
  messages: Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: `${id} turn ${i}. ` + 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(4),
    citations: [],
  })),
})

async function run(kind, launcher, folder) {
  console.log(`== ${kind}`)
  const browser = await launcher.launch({ headless: true })
  try {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } })
    await ctx.addInitScript(({ token, exp, tenant }) => {
      localStorage.setItem('fileengine_auth', JSON.stringify({ accessToken: token, refreshToken: '', expiresAt: exp }))
      localStorage.setItem('fileengine_tenant', tenant)
    }, { token, exp: Date.now() + expiresIn * 1000, tenant: TENANT })
    // The conversation list and two saved chats.
    await ctx.route(/\/csai\/.*conversations(\/[^/?]+)?(\?.*)?$/, async (route) => {
      const url = route.request().url()
      const m = url.match(/conversations\/([^/?]+)/)
      const body = m ? longChat(decodeURIComponent(m[1]))
        : { conversations: [{ id: 'Chat-A', title: 'Chat-A', updated_at: 't' },
                            { id: 'Chat-B', title: 'Chat-B', updated_at: 't' }] }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    })
    // A chat socket that answers every turn at once.
    await ctx.routeWebSocket(/\/chat/, (ws) => {
      ws.onMessage((m) => {
        if (!String(m).includes('"message"')) return
        ws.send(JSON.stringify({ type: 'token', text: 'ok' }))
        ws.send(JSON.stringify({ type: 'done' }))
      })
    })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(String(e)))
    await p.goto(`${APP}/chat`)
    const open = async (title) => {
      await p.locator('.conv-open', { hasText: title }).click()
      await p.locator('.msg', { hasText: `${title} turn 39` }).first().waitFor({ timeout: 10000 })
    }
    const web = p.getByLabel('Web search', { exact: true })

    // ── web search per chat
    await open('Chat-A')
    await web.check()
    await open('Chat-B')
    assert(!(await web.isChecked()), `${kind}: another chat has its own Web search (off)`)
    await open('Chat-A')
    assert(await web.isChecked(), `${kind}: reopening a chat restores its Web search (on)`)

    // ── report folder per chat
    const hint = p.locator('.rt-hint code').first()
    await p.getByRole('button', { name: /Generate report/ }).click()
    await p.locator('.fb-folder', { hasText: folder }).click()
    await p.locator('.rt-input').fill('first-report')
    await p.locator('.rt-primary').click()
    await p.locator('.rt-root').waitFor({ state: 'detached' })
    await sleep(300)
    await p.getByRole('button', { name: /Generate report/ }).click()
    await sleep(500)
    assert((await hint.textContent()) === `/${folder}`, `${kind}: the next report opens in the same folder`, await hint.textContent())
    await p.locator('.rt-actions .rt-btn', { hasText: 'Cancel' }).click()
    await open('Chat-B')
    await p.getByRole('button', { name: /Generate report/ }).click()
    await sleep(500)
    assert((await hint.textContent()) === '/', `${kind}: another chat's report starts at Home`, await hint.textContent())
    await p.locator('.rt-actions .rt-btn', { hasText: 'Cancel' }).click()
    await open('Chat-A')
    await p.getByRole('button', { name: /Generate report/ }).click()
    await sleep(500)
    assert((await hint.textContent()) === `/${folder}`, `${kind}: back in the first chat, its folder again`, await hint.textContent())
    await p.locator('.rt-actions .rt-btn', { hasText: 'Cancel' }).click()

    // ── scroll on return
    const list = p.locator('.messages')
    await list.evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
    await sleep(200)
    await p.getByRole('link', { name: 'Files', exact: true }).click()
    await p.locator('tbody tr').first().waitFor({ timeout: 30000 })
    await p.getByRole('link', { name: 'AI Research Chat' }).click()
    await sleep(500)
    const gap = await list.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
    assert(gap <= 2, `${kind}: back on the chat, the latest message is in view`, `gap ${gap}px`)
    assert(!errors.length, `${kind}: no page errors`, errors.join(' | '))
  } finally {
    await browser.close()
  }
}

async function main() {
  token = await login()
  assert(!!token, 'signed in')
  const folder = `chat-memory-${Date.now()}`
  const uid = (await json(await fetch(`${BRIDGE}/v1/dirs/${ROOT}`, { method: 'POST',
    headers: H({ 'Content-Type': 'application/json' }), body: JSON.stringify({ name: folder }) })))?.uid
  if (!uid) throw new Error('could not create the test folder')
  try {
    for (const kind of BROWSERS) {
      const launcher = { chromium, firefox }[kind]
      if (!launcher) { assert(false, `unknown browser ${kind}`); continue }
      await run(kind, launcher, folder)
    }
  } finally {
    await fetch(`${BRIDGE}/v1/dirs/${uid}`, { method: 'DELETE', headers: H() }).catch(() => {})
  }
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
