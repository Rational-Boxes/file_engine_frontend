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
 * End-to-end: a large PDF shows its first page before the file has arrived
 * (design_documents/PDF_RANGE_STREAMING_PLAN.md §5).
 *
 * A headless Chromium opens the preview of a freshly uploaded (storage v2,
 * "seek") PDF on a throttled link. Measured from the browser's own network
 * events: when page 1 has drawn, only a fraction of the file has been received;
 * jumping to the last page is served by later byte ranges. Then an older
 * ("scan") PDF, if one is given or found, must be read in ONE request, as
 * before — many ranges there would each cost the core a whole-file read.
 *
 *   FE_PASS=… node e2e/pdf-streaming.mjs
 * Env: FE_PASS (required); APP_URL (Vite, :3000), BRIDGE_URL, FE_USER, FE_TENANT,
 * MAILHOG_URL, THROTTLE_KBPS (default 20000), PAGES (default 25), V1_UID,
 * PDF_FILE (a PDF of PAGES pages to use instead of the generated one), TOKEN
 * (a bridge session, to skip the sign-in), TRACE=1 (list the requests).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { chromium } from 'playwright-core'

const APP = process.env.APP_URL || 'http://localhost:3000'
const BRIDGE = process.env.BRIDGE_URL || 'http://localhost:8090'
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025'
const USER = process.env.FE_USER || 'testuser@rationalboxes.com'
const PASS = process.env.FE_PASS
const TENANT = process.env.FE_TENANT || 'default'
const KBPS = Number(process.env.THROTTLE_KBPS || 20000)
const PAGES = Number(process.env.PAGES || 25)
const ROOT = '00000000-0000-0000-0000-000000000000'
if (!PASS) { console.error('FE_PASS is required.'); process.exit(1) }

let passed = 0
let failed = 0
const assert = (c, m) => { if (c) { passed++; console.log('  ✓', m) } else { failed++; console.error('  ✗', m) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const json = async (r) => { const t = await r.text(); try { return JSON.parse(t) } catch { return t } }

let token = process.env.TOKEN || ''
let expiresIn = 900
const H = (x = {}) => ({ Authorization: `Bearer ${token}`, 'X-Tenant': TENANT, ...x })

async function login() {
  const basic = Buffer.from(`${USER}:${PASS}`).toString('base64')
  const first = await json(await fetch(`${BRIDGE}/v1/auth/token`, { method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'X-Tenant': TENANT } }))
  if (first?.token) { expiresIn = first.expires_in || expiresIn; return first.token }
  const J = { 'Content-Type': 'application/json' }
  await fetch(`${MAILHOG}/api/v1/messages`, { method: 'DELETE' }).catch(() => {})
  await fetch(`${BRIDGE}/v1/auth/2fa`, { method: 'POST', headers: J,
    body: JSON.stringify({ mfa_token: first.mfa_token, action: 'send', method: 'email' }) })
  let code = ''
  for (let i = 0; i < 40 && !code; i++) {
    await sleep(250)
    const raw = (await json(await fetch(`${MAILHOG}/api/v2/messages`)))?.items?.[0]?.Content?.Body || ''
    code = (raw.replace(/=\r?\n/g, '').match(/\b(\d{6})\b/) || [])[1] || ''
  }
  const done = await json(await fetch(`${BRIDGE}/v1/auth/2fa`, { method: 'POST', headers: J,
    body: JSON.stringify({ mfa_token: first.mfa_token, method: 'email', code }) }))
  expiresIn = done.expires_in || expiresIn
  return done.token
}

/** A non-linearized PDF of PAGES pages, each carrying ~1 MB of incompressible image. */
function bigPdf() {
  return execFileSync('python3', ['-c', `
import os, sys, pymupdf
d = pymupdf.open()
for i in range(${PAGES}):
    p = d.new_page(width=595, height=842)
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 600, 600), False)
    pix.set_rect(pix.irect, (0, 0, 0))
    raw = bytearray(os.urandom(600 * 600 * 3))
    pix = pymupdf.Pixmap(pymupdf.csRGB, 600, 600, bytes(raw), False)
    p.insert_image(pymupdf.Rect(40, 120, 555, 635), pixmap=pix)
    p.insert_text((50, 80), f"Page {i + 1} of ${PAGES}", fontsize=24)
sys.stdout.buffer.write(d.tobytes(garbage=0, deflate=True))`], { maxBuffer: 1 << 28 })
}

async function upload(name, bytes) {
  const uid = (await json(await fetch(`${BRIDGE}/v1/dirs/${ROOT}/files`, { method: 'POST',
    headers: H({ 'Content-Type': 'application/json' }), body: JSON.stringify({ name }) }))).uid
  const r = await fetch(`${BRIDGE}/v1/files/${uid}/content`, { method: 'PUT',
    headers: H({ 'Content-Type': 'application/octet-stream' }), body: bytes })
  if (!r.ok) throw new Error(`upload ${r.status}`)
  return uid
}

/** The preview page opens a PDF once csai has written its still image. */
async function waitForRenditions(uid, ms = 300000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const r = await json(await fetch(`${BRIDGE}/v1/files/${uid}/renditions`, { headers: H() }))
    const names = (r?.entries || r || []).map((e) => e.name || '')
    if (names.some((n) => /-(preview|thumbnail)\./.test(n))) return true
    await sleep(3000)
  }
  return false
}

async function rangeMethod(uid) {
  const r = await fetch(`${BRIDGE}/v1/files/${uid}/content`, { headers: H({ Range: 'bytes=0-1023' }) })
  await r.arrayBuffer()
  return { status: r.status, method: r.headers.get('x-range-method') || '' }
}

/** An older PDF on this stack (stored before v2, so read by "scan"), if any. */
async function findScanPdf() {
  if (process.env.V1_UID) return process.env.V1_UID
  const list = await json(await fetch(`${BRIDGE}/v1/dirs/${ROOT}`, { headers: H() }))
  const entries = list?.entries || list || []
  for (const e of entries) {
    if (!/\.pdf$/i.test(e.name || '') || e.type === 'directory') continue
    if ((await rangeMethod(e.uid)).method === 'scan') return e.uid
  }
  return ''
}

async function openPreview(browser, uid) {
  const p = await browser.newPage({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true })
  await p.addInitScript(({ token, exp, tenant }) => {
    localStorage.setItem('fileengine_auth', JSON.stringify({ accessToken: token, refreshToken: '', expiresAt: exp }))
    localStorage.setItem('fileengine_tenant', tenant)
  }, { token, exp: Date.now() + expiresIn * 1000, tenant: TENANT })
  const cdp = await p.context().newCDPSession(p)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 20,
    downloadThroughput: (KBPS * 1000) / 8, uploadThroughput: (KBPS * 1000) / 8,
  })
  const reqs = new Map()      // requestId -> { status, range, bytes }
  const want = `/v1/files/${uid}/content`
  cdp.on('Network.requestWillBeSent', (e) => {
    if (e.request.url.includes(want)) {
      reqs.set(e.requestId, { status: 0, range: e.request.headers.Range || e.request.headers.range || '', bytes: 0,
                              at: Date.now() })
    }
  })
  cdp.on('Network.responseReceived', (e) => { const r = reqs.get(e.requestId); if (r) r.status = e.response.status })
  cdp.on('Network.dataReceived', (e) => { const r = reqs.get(e.requestId); if (r) r.bytes += e.dataLength })
  p.errors = []
  p.on('pageerror', (e) => p.errors.push(String(e)))
  p.logs = []
  p.on('console', (m) => p.logs.push(`${m.type()}: ${m.text()}`))
  p.on('response', async (r) => {
    if (r.status() >= 400) p.logs.push(`HTTP ${r.status()} ${r.url()} ${(await r.text().catch(() => '')).slice(0, 200)}`)
  })
  const t0 = Date.now()
  await p.goto(`${APP}/preview/${uid}`)
  return { p, reqs, t0, received: () => [...reqs.values()].reduce((s, r) => s + r.bytes, 0) }
}

const pageDrawn = (p, n, timeout) => p.waitForFunction((n) => {
  const pg = document.querySelector(`.pv-container .page[data-page-number="${n}"]`)
  return !!pg && pg.getAttribute('data-loaded') === 'true' && !!pg.querySelector('canvas')
}, n, { timeout })

async function main() {
  if (!token) token = await login()
  assert(!!token, 'signed in')
  // PDF_FILE: measure a given PDF instead (e.g. a linearized copy of one).
  const bytes = process.env.PDF_FILE ? readFileSync(process.env.PDF_FILE) : bigPdf()
  const total = bytes.length
  console.log(`-- a ${PAGES}-page, ${(total / 1048576).toFixed(1)} MiB PDF at ${KBPS / 1000} Mbit/s --`)
  const uid = await upload(`pdf-streaming-${Date.now()}.pdf`, bytes)
  const browser = await chromium.launch({ headless: true })
  try {
    const probe = await rangeMethod(uid)
    assert(probe.status === 206 && probe.method === 'seek',
      `the bridge says a new file is read by seek (${probe.status} ${probe.method || 'no header'})`)

    assert(await waitForRenditions(uid), 'csai wrote the preview image')
    const v = await openPreview(browser, uid)
    try {
      await pageDrawn(v.p, 1, Number(process.env.FIRST_PAGE_TIMEOUT || 120000))
    } catch (e) {
      console.error('   requests:', JSON.stringify([...v.reqs.values()]))
      console.error('   errors:', v.p.errors.slice(0, 5), '\n   console:', v.p.logs.slice(-15))
      console.error('   viewer error:', await v.p.textContent('.pv-err').catch(() => '(none)'), 'url:', v.p.url())
      await v.p.screenshot({ path: process.env.SHOT || '/tmp/pdf-streaming-fail.png' }).catch(() => {})
      throw e
    }
    const atFirst = v.received()
    const tFirst = Date.now() - v.t0
    if (process.env.TRACE) {
      for (const r of v.reqs.values()) console.log(`   +${((r.at - v.t0) / 1000).toFixed(2)}s ${r.status} ${r.range || '(whole)'} ${r.bytes}`)
    }
    const fullSecs = (total * 8) / (KBPS * 1000)
    console.log(`   page 1 after ${(tFirst / 1000).toFixed(1)} s, ${(atFirst / 1048576).toFixed(2)} MiB received ` +
      `(${((100 * atFirst) / total).toFixed(1)} %); a whole download needs ≥ ${fullSecs.toFixed(1)} s`)
    assert(atFirst <= total * 0.25, `page 1 drew having received ≤ 25 % of the file (${((100 * atFirst) / total).toFixed(1)} %)`)
    assert(tFirst / 1000 < fullSecs, 'page 1 drew sooner than the whole file could have arrived')
    const ranged = [...v.reqs.values()].filter((r) => r.status === 206)
    assert(ranged.length > 0 && ranged.every((r) => /^bytes=\d+-\d+$/.test(r.range)),
      `the rest came by byte ranges (${ranged.length} so far)`)
    const before = ranged.length
    // Jump to the last page: served by later ranges, and it draws.
    await v.p.evaluate((n) => {
      const pg = document.querySelector(`.pv-container .page[data-page-number="${n}"]`)
      pg?.scrollIntoView()
    }, PAGES)
    await pageDrawn(v.p, PAGES, 120000)
    const after = [...v.reqs.values()].filter((r) => r.status === 206).length
    assert(after > before, `page ${PAGES} was fetched by further ranges (${after - before} more)`)
    assert(v.received() < total, `still less than the whole file after the last page (${((100 * v.received()) / total).toFixed(1)} %)`)
    assert(v.p.errors.length === 0, `no page errors${v.p.errors.length ? `: ${v.p.errors[0]}` : ''}`)
    const text = await v.p.textContent(`.pv-container .page[data-page-number="${PAGES}"] .textLayer`).catch(() => '')
    assert((text || '').includes(`Page ${PAGES} of ${PAGES}`), 'the last page is the right page')

    // Saving markup needs the whole document: PDF.js must fetch what is still
    // missing, by ranges, and hand back a complete file.
    const saved = await v.p.evaluate(async () => {
      const el = document.querySelector('.pv')
      const inst = el && el.__vueParentComponent
      const api = inst && (inst.exposed || inst.proxy)
      if (!api || !api.saveBytes) return { err: 'no saveBytes on the viewer' }
      const b = await api.saveBytes()
      return { len: b.length, head: String.fromCharCode(...b.slice(0, 5)) }
    }).catch((e) => ({ err: String(e) }))
    assert(!saved.err && saved.head === '%PDF-' && saved.len >= total,
      `saving the document fetches the rest and returns a whole PDF (${saved.err || `${saved.len} of ${total} bytes`})`)

    // The viewer's Download: not from memory (it is not all there) but streamed
    // through a download ticket — the full file, under its name.
    const [dl] = await Promise.all([
      v.p.waitForEvent('download', { timeout: 60000 }),
      v.p.click('.pv-download'),
    ]).catch(() => [null])
    let dlSize = -1
    if (dl) {
      const path = await dl.path().catch(() => null)
      if (path) dlSize = statSync(path).size
    }
    assert(dl && dlSize === total && /\.pdf$/.test(dl.suggestedFilename()),
      `Download saves the whole file (${dlSize} of ${total} bytes, ${dl?.suggestedFilename() || 'no download'})`)
    await v.p.close()

    const scanUid = await findScanPdf()
    if (!scanUid) {
      console.log('   (no older "scan" PDF here — set V1_UID to check one)')
    } else {
      console.log(`-- an older PDF (${scanUid}) --`)
      const s = await openPreview(browser, scanUid)
      await pageDrawn(s.p, 1, 120000)
      await sleep(1500)
      const list = [...s.reqs.values()]
      assert(list.length === 1 && list[0].status === 200,
        `read in ONE whole request, never by ranges (${list.map((r) => r.status).join(',')})`)
      await s.p.close()
    }
  } finally {
    await browser.close()
    await fetch(`${BRIDGE}/v1/files/${uid}`, { method: 'DELETE', headers: H() }).catch(() => {})
  }
  console.log(`\n== results: ${passed} passed, ${failed} failed ==`)
  process.exit(failed ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
