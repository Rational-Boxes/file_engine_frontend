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
 * End-to-end: a research-chat answer streaming fast, in real browsers.
 *
 * The chat used to re-render (Markdown + sanitize, every message) per token;
 * past a few KB of answer one render outlasted the gap between tokens and the
 * SPA froze — and, because ChatView sits in <KeepAlive>, it kept freezing
 * after the user switched to Files. This drives that exact path against the
 * real SPA with the chat WebSocket mocked (so the token rate is controlled):
 *
 *   visible  — the page keeps up with a 200 token/s stream (timer lag bounded);
 *   away     — on Files with the stream running behind, the main thread is
 *              free (timer lag) and a click opens a file's drawer promptly;
 *   return   — back on the chat, everything that arrived while away is shown
 *              at once, and the stream carries on;
 *   done     — the finished answer is whole, ending in the last token sent.
 *
 *   FE_PASS=… node e2e/chat-background-stream.mjs
 * Env: FE_PASS (required); APP_URL, BRIDGE_URL, FE_USER, FE_TENANT, MAILHOG_URL,
 * BROWSERS (default "chromium,firefox"), TOKENS (default 6000), GAP_MS (5).
 */
import { chromium, firefox } from 'playwright-core'

const APP = process.env.APP_URL || 'http://localhost:3000'
const BRIDGE = process.env.BRIDGE_URL || 'http://localhost:8090'
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025'
const USER = process.env.FE_USER || 'testuser@rationalboxes.com'
const PASS = process.env.FE_PASS
const TENANT = process.env.FE_TENANT || 'default'
const BROWSERS = (process.env.BROWSERS || 'chromium,firefox').split(',').map((s) => s.trim()).filter(Boolean)
const TOKENS = +(process.env.TOKENS || 6000)
const GAP = +(process.env.GAP_MS || 5)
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

/** Token i, with a unique marker every 20 so "has it arrived" is checkable. */
function chunk(i) {
  if (i % 20 === 0) return `\n\nPara M${i} — the fire rating is **60 minutes** (see [1]).\n\n- item ${i}\n`
  return ` w${i % 7}`
}

async function run(kind, launcher, fileName) {
  console.log(`== ${kind}`)
  const browser = await launcher.launch({ headless: true })
  let sent = 0
  let streaming = true
  try {
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } })
    await ctx.addInitScript(({ token, exp, tenant }) => {
      localStorage.setItem('fileengine_auth', JSON.stringify({ accessToken: token, refreshToken: '', expiresAt: exp }))
      localStorage.setItem('fileengine_tenant', tenant)
      // How late a 50 ms timer fires = how long input would wait.
      window.__lag = []
      let last = performance.now()
      setInterval(() => { const n = performance.now(); window.__lag.push(n - last - 50); last = n }, 50)
    }, { token, exp: Date.now() + expiresIn * 1000, tenant: TENANT })
    await ctx.routeWebSocket(/\/chat/, (ws) => {
      ws.onMessage(async (m) => {
        if (!String(m).includes('"message"')) return
        ws.send(JSON.stringify({ type: 'conversation', id: `e2e-bg-${process.pid}` }))
        for (let i = 0; i < TOKENS && streaming; i++) {
          ws.send(JSON.stringify({ type: 'token', text: chunk(i) }))
          sent = i + 1
          await sleep(GAP)
        }
        ws.send(JSON.stringify({ type: 'done' }))
        streaming = false
      })
    })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(String(e)))
    const measure = async (ms) => {
      await p.evaluate(() => { window.__lag = [] })
      await sleep(ms)
      const l = await p.evaluate(() => window.__lag)
      return { ticks: l.length, expect: Math.round(ms / 50), max: Math.max(0, ...l) }
    }
    /** Highest marker the visible answer holds. */
    const shownUpTo = () => p.evaluate(() => {
      let best = -1
      for (const host of document.querySelectorAll('.msg.assistant .text')) {
        for (const m of (host.shadowRoot?.textContent || '').matchAll(/Para M(\d+)/g)) best = Math.max(best, +m[1])
      }
      return best
    })

    await p.goto(`${APP}/chat`)
    const box = p.locator('form.composer textarea, form.composer input').first()
    await box.waitFor({ timeout: 30000 })
    await box.fill('What are the fire ratings?')
    await p.locator('form.composer button[type=submit]').click()
    await sleep(1500)

    const vis = await measure(3000)
    assert(vis.max < 250, `${kind}: chat visible, streaming ${Math.round(1000 / GAP)} tok/s: no stall over 250 ms`, `max ${vis.max.toFixed(0)} ms`)
    assert(vis.ticks >= vis.expect * 0.8, `${kind}: and the page keeps its timers (${vis.ticks}/${vis.expect})`)

    await p.getByRole('link', { name: 'Files', exact: true }).click({ timeout: 10000 })
    const row = p.locator('tbody tr', { hasText: fileName }).first()
    await row.waitFor({ timeout: 30000 })
    const away = await measure(4000)
    assert(away.max < 100, `${kind}: on Files with the chat streaming behind: no stall over 100 ms`, `max ${away.max.toFixed(0)} ms`)
    const t0 = Date.now()
    await row.getByText(fileName).click({ timeout: 10000 })
    await p.locator('nav.tabs').waitFor({ timeout: 10000 })
    const clickMs = Date.now() - t0
    assert(clickMs < 2000, `${kind}: a file click opens its drawer promptly (${clickMs} ms)`)
    await p.locator('.drawer-head .x').click()
    assert(streaming, `${kind}: the stream was still running while away (${sent}/${TOKENS} sent)`)

    const sentBeforeReturn = sent
    await p.getByRole('link', { name: 'AI Research Chat' }).click({ timeout: 10000 })
    await sleep(400)
    const lastMarker = Math.floor((sentBeforeReturn - 1) / 20) * 20
    const shown = await shownUpTo()
    assert(shown >= lastMarker, `${kind}: back on the chat, text that arrived while away is shown (M${shown} ≥ M${lastMarker})`)
    await sleep(1500)
    assert((await shownUpTo()) > shown || !streaming, `${kind}: and the stream carries on drawing`)

    // Finish it early, then check the answer ends in the last token sent.
    streaming = false
    await sleep(500)
    const finalMarker = Math.floor((sent - 1) / 20) * 20
    await p.waitForFunction(() => !document.querySelector('.msg.assistant .bubble[aria-busy="true"]'), null, { timeout: 15000 })
    assert((await shownUpTo()) === finalMarker, `${kind}: the finished answer is whole (ends at M${finalMarker})`)
    assert(!errors.length, `${kind}: no page errors`, errors.join(' | '))
  } finally {
    streaming = false
    await browser.close()
  }
}

async function main() {
  token = await login()
  assert(!!token, 'signed in')
  // A file to click on the Files view.
  const fileName = `chat-bg-${Date.now()}.txt`
  const uid = (await json(await fetch(`${BRIDGE}/v1/dirs/${ROOT}/files`, { method: 'POST',
    headers: H({ 'Content-Type': 'application/json' }), body: JSON.stringify({ name: fileName }) }))).uid
  await fetch(`${BRIDGE}/v1/files/${uid}/content`, { method: 'PUT',
    headers: H({ 'Content-Type': 'application/octet-stream' }), body: Buffer.from('x\n') })
  for (const kind of BROWSERS) {
    const launcher = { chromium, firefox }[kind]
    if (!launcher) { assert(false, `unknown browser ${kind}`); continue }
    await run(kind, launcher, fileName)
  }
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
