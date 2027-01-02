#!/usr/bin/env node
// Copyright (C) 2027 James Hickman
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
 * End-to-end: chunked, resumable uploads in a real browser, against the live
 * stack (file_engine_core design_documents/PROPOSAL_chunked_uploads.md §6).
 *
 * A 300 MB file is picked in the file browser, as a person would pick it.
 * Part requests are gated with page.route so the timing is deterministic on a
 * fast localhost: "fail" aborts the request (a real network error to the app),
 * "hold" never answers it.
 *
 *  1. chunked + a network cut: parts go up at most 3 at a time; two attempts
 *     are cut and retried; the file commits once and is byte-identical;
 *  2. reload mid-upload, then re-pick: the tray offers the interrupted upload;
 *     picking the same file again sends ONLY the parts the server lacks;
 *  3. cancel: the session is DELETEd, nothing appears in the folder;
 *  4. fallback: with no /v1/capabilities (an older bridge) a large file takes
 *     the single PUT;
 *  5. sign-out discards a parked upload on the server and forgets it locally.
 *
 *   FE_PASS=… node e2e/chunked-upload.mjs
 * Env: FE_PASS (required); APP_URL, BRIDGE_URL, FE_USER, FE_TENANT, MAILHOG_URL,
 *      SIZE_MB (default 300).
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, openSync, writeSync, closeSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { signIn, signedInContext } from './lib/session.mjs'

const APP = process.env.APP_URL || 'http://localhost:3000'
const BRIDGE = process.env.BRIDGE_URL || 'http://localhost:8090'
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025'
const USER = process.env.FE_USER || 'testuser@rationalboxes.com'
const PASS = process.env.FE_PASS
const TENANT = process.env.FE_TENANT || 'default'
const SIZE_MB = Number(process.env.SIZE_MB || 300)
const ROOT = '00000000-0000-0000-0000-000000000000'
const MiB = 1024 * 1024
if (!PASS) { console.error('FE_PASS is required.'); process.exit(1) }

let passed = 0
let failed = 0
const assert = (c, m, extra = '') => {
  if (c) { passed++; console.log('  ✓', m) } else { failed++; console.error('  ✗', m, extra) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const json = async (r) => { const t = await r.text(); try { return JSON.parse(t) } catch { return t } }
async function until(fn, ms = 60000, step = 100) {
  const t0 = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - t0 > ms) return v
    await sleep(step)
  }
}

let token = ''
const H = (x = {}) => ({ Authorization: `Bearer ${token}`, 'X-Tenant': TENANT, ...x })
const JH = (x = {}) => H({ 'Content-Type': 'application/json', ...x })
const mkdir = async (parent, name) => (await json(await fetch(`${BRIDGE}/v1/dirs/${parent}`, {
  method: 'POST', headers: JH(), body: JSON.stringify({ name }) }))).uid
const listDir = async (uid) => {
  const d = await json(await fetch(`${BRIDGE}/v1/dirs/${uid}`, { headers: H() }))
  return d.entries || d.children || d.items || (Array.isArray(d) ? d : [])
}
const sessionOf = async (id) => {
  const r = await fetch(`${BRIDGE}/v1/uploads/${id}`, { headers: H() })
  return { status: r.status, body: await json(r) }
}
async function contentSha(uid) {
  const r = await fetch(`${BRIDGE}/v1/files/${uid}/content`, { headers: H() })
  return createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex')
}

const work = mkdtempSync(join(tmpdir(), 'chunked-upload-'))
/** A file of random bytes on disk, written in 8 MiB pieces: -> { path, sha } */
function makeFile(name, bytes) {
  const path = join(work, name)
  const fd = openSync(path, 'w')
  const h = createHash('sha256')
  for (let left = bytes; left > 0;) {
    const b = randomBytes(Math.min(left, 8 * MiB))
    writeSync(fd, b)
    h.update(b)
    left -= b.length
  }
  closeSync(fd)
  return { path, sha: h.digest('hex'), size: bytes }
}

/**
 * Watches one page's upload traffic and, with { gated: true }, gates its part
 * requests: gate(part, attempt) -> 'pass' | 'fail' | 'hold'.
 *
 * Gate only where a test needs it: an intercepted request's body is copied to
 * this process over CDP, and a few hundred MB of that crashed the renderer.
 * Without the gate, parts are counted from the page's own request events.
 */
async function instrument(page, { gated = false } = {}) {
  const t = {
    gate: () => 'pass',
    attempts: new Map(),   // part -> attempts seen
    finished: new Set(),   // parts the server answered 2xx
    partLog: [],           // every part index requested, in order
    inFlight: 0,
    peak: 0,
    created: [],           // upload ids from POST /v1/uploads
    deleted: [],           // upload ids DELETEd
    singlePuts: 0,
    creates: 0,
    reset() {
      this.attempts.clear(); this.finished.clear(); this.partLog = []
      this.inFlight = 0; this.peak = 0; this.created = []; this.deleted = []
      this.singlePuts = 0; this.creates = 0
    },
  }
  const partOf = (url) => {
    const m = url.match(/\/v1\/uploads\/([^/]+)\/parts\/(\d+)/)
    return m ? { id: m[1], part: Number(m[2]) } : null
  }
  const count = (url) => {
    const { part } = partOf(url)
    const n = (t.attempts.get(part) || 0) + 1
    t.attempts.set(part, n)
    t.partLog.push(part)
    return { part, n }
  }
  if (gated) await page.route(/\/v1\/uploads\/[^/]+\/parts\/\d+/, async (route) => {
    const { part, n } = count(route.request().url())
    const verdict = t.gate(part, n)
    if (verdict === 'fail') return route.abort('connectionreset')
    if (verdict === 'hold') return   // never answered: the page "hangs" here
    return route.continue()
  })
  page.on('request', (r) => {
    const u = r.url()
    if (r.method() === 'PUT' && partOf(u)) {
      if (!gated) count(u)
      t.inFlight++
      t.peak = Math.max(t.peak, t.inFlight)
    }
    if (r.method() === 'PUT' && /\/v1\/files\/[^/]+\/content$/.test(u)) t.singlePuts++
    if (r.method() === 'POST' && /\/v1\/uploads$/.test(u)) t.creates++
    if (r.method() === 'DELETE' && /\/v1\/uploads\/[^/]+$/.test(u)) t.deleted.push(u.split('/').pop())
  })
  const settle = (r, ok) => {
    const p = partOf(r.url())
    if (r.method() !== 'PUT' || !p) return
    t.inFlight = Math.max(0, t.inFlight - 1)
    if (ok) t.finished.add(p.part)
  }
  page.on('requestfinished', async (r) => {
    const resp = await r.response().catch(() => null)
    settle(r, !!resp && resp.status() < 300)
  })
  page.on('requestfailed', (r) => settle(r, false))
  page.on('response', async (resp) => {
    if (resp.request().method() === 'POST' && /\/v1\/uploads$/.test(resp.url()) && resp.status() === 201) {
      const b = await resp.json().catch(() => null)
      if (b?.upload_id) t.created.push(b.upload_id)
    }
  })
  return t
}

const trayText = (p) => p.locator('.tray').innerText().catch(() => '')
const uploadRecords = (p) => p.evaluate(() =>
  Object.keys(localStorage).filter((k) => k.startsWith('fe_uploads:')).map((k) => JSON.parse(localStorage.getItem(k))).flat())

async function openFolder(p, folder) {
  await p.goto(`${APP}/files?folder=${folder}`)
  await p.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 })
  // Wait for the identity, which keys the resume record.
  await until(() => p.evaluate(() => !!document.querySelector('header')), 15000)
  await sleep(500)
}

async function main() {
  ;({ token } = await signIn({ bridge: BRIDGE, mailhog: MAILHOG, user: USER, pass: PASS, tenant: TENANT }))
  assert(!!token, 'signed in')
  const caps = await json(await fetch(`${BRIDGE}/v1/capabilities`, { headers: H() }))
  if (caps?.uploads?.chunked !== true) {
    console.error(`SKIP: the bridge at ${BRIDGE} does not offer chunked uploads`)
    process.exit(0)
  }
  const top = await mkdir(ROOT, `chunked_ui_${Date.now()}`)
  assert(!!top, 'working folder')

  console.log(`\nmaking a ${SIZE_MB} MB file`)
  const big = makeFile('survey.bin', SIZE_MB * MiB + 12345)
  const parts = Math.ceil(big.size / (64 * MiB))

  const browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] })
  try {
    const session = { token, expiresIn: 3600, tenant: TENANT }

    // ── 1. chunked + network cut ─────────────────────────────────────────────
    console.log('1. chunked upload through a network cut')
    {
      const ctx = await signedInContext(browser, session)
      const p = await ctx.newPage()
      const errors = []
      p.on('pageerror', (e) => errors.push(String(e)))
      const t = await instrument(p, { gated: true })
      await openFolder(p, top)
      // Part 1's first two attempts are cut.
      t.gate = (part, n) => (part === 1 && n <= 2 ? 'fail' : 'pass')
      await p.setInputFiles('input[type=file]', big.path)
      const done = await until(async () => /Done/.test(await trayText(p)), 240000, 250)
      assert(done, 'the tray reports the upload done', await trayText(p))
      assert(t.creates === 1 && t.singlePuts === 0, 'it went chunked (one session, no single PUT)',
        `creates=${t.creates} singlePuts=${t.singlePuts}`)
      assert(t.finished.size === parts, `every one of the ${parts} parts arrived`, [...t.finished].join(','))
      assert(t.attempts.get(1) === 3, 'the cut part was retried until it went through', String(t.attempts.get(1)))
      assert(t.peak > 1 && t.peak <= 3, `parts went in parallel, at most 3 at once (peak ${t.peak})`)
      const entries = await listDir(top)
      const f = entries.filter((e) => e.name === 'survey.bin')
      assert(f.length === 1, 'exactly one file appeared', JSON.stringify(entries.map((e) => e.name)))
      if (f[0]) assert(await contentSha(f[0].uid) === big.sha, 'the stored file is byte-identical')
      assert((await uploadRecords(p)).length === 0, 'no resume record is left behind')
      assert(errors.length === 0, 'no page errors', errors.join(' | '))
      await ctx.close()
    }

    // ── 2. reload mid-upload, then re-pick ──────────────────────────────────
    console.log('2. reload mid-upload, then select the same file again')
    const second = makeFile('second.bin', SIZE_MB * MiB + 777)
    {
      const ctx = await signedInContext(browser, session)
      let p = await ctx.newPage()
      let t = await instrument(p, { gated: true })
      await openFolder(p, top)
      t.gate = (part) => (part <= 1 ? 'pass' : 'hold')
      await p.setInputFiles('input[type=file]', second.path)
      await until(() => t.finished.has(0) && t.finished.has(1), 120000)
      const id = t.created[0]
      assert(!!id && t.finished.size === 2, 'parts 0 and 1 arrived; the rest are stalled', `${id} ${[...t.finished]}`)
      const recs = await uploadRecords(p)
      assert(recs.length === 1 && recs[0].uploadId === id, 'the session is remembered for resume', JSON.stringify(recs))
      assert(!JSON.stringify(await p.evaluate(() => ({ ...localStorage }))).includes(USER),
        'the record does not carry the user\'s address')

      await p.reload()
      await p.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 })
      const offered = await until(async () => /Interrupted uploads[\s\S]*second\.bin/.test(await trayText(p)), 15000)
      assert(offered, 'after the reload the tray offers the interrupted upload', await trayText(p))
      const s = await sessionOf(id)
      assert(s.status === 200 && JSON.stringify(s.body.received) === '[0,1]',
        'the server still holds parts 0 and 1', JSON.stringify(s.body))

      // A fresh listener on the reloaded page; re-pick.
      await p.close()
      p = await ctx.newPage()
      t = await instrument(p, { gated: false })
      await openFolder(p, top)
      await p.setInputFiles('input[type=file]', second.path)
      const done = await until(async () => /Done/.test(await trayText(p)), 240000, 250)
      assert(done, 'the resumed upload completes', await trayText(p))
      assert(t.creates === 0, 'no new session was created', String(t.creates))
      const sent = [...new Set(t.partLog)].sort((a, b) => a - b)
      const want = Array.from({ length: parts - 2 }, (_, i) => i + 2)
      assert(JSON.stringify(sent) === JSON.stringify(want), `only the missing parts were sent (${want})`, String(sent))
      const f = (await listDir(top)).filter((e) => e.name === 'second.bin')
      assert(f.length === 1, 'one file')
      if (f[0]) assert(await contentSha(f[0].uid) === second.sha, 'the resumed file is byte-identical')
      assert(!/Interrupted uploads/.test(await trayText(p)), 'the tray no longer offers it')
      assert((await uploadRecords(p)).length === 0, 'the resume record is gone')
      await ctx.close()
    }

    // ── 3. cancel ───────────────────────────────────────────────────────────
    console.log('3. cancel')
    {
      const third = makeFile('cancel-me.bin', 100 * MiB)
      const ctx = await signedInContext(browser, session)
      const p = await ctx.newPage()
      const t = await instrument(p, { gated: true })
      await openFolder(p, top)
      t.gate = (part) => (part === 0 ? 'pass' : 'hold')
      await p.setInputFiles('input[type=file]', third.path)
      await until(() => t.finished.has(0), 120000)
      const id = t.created[0]
      await p.locator('[data-test="cancel-upload"]').click()
      const cancelled = await until(async () => /Cancelled/.test(await trayText(p)), 15000)
      assert(cancelled, 'the tray reads "Cancelled"', await trayText(p))
      await until(() => t.deleted.includes(id), 10000)
      assert(t.deleted.includes(id), 'the session was DELETEd')
      assert(await until(async () => (await sessionOf(id)).status === 404, 10000), 'the server no longer has it')
      assert(!(await listDir(top)).some((e) => e.name === 'cancel-me.bin'), 'nothing appeared in the folder')
      assert((await uploadRecords(p)).length === 0, 'and nothing is remembered')
      await ctx.close()
    }

    // ── 4. fallback to the single PUT ───────────────────────────────────────
    console.log('4. an older bridge: no capabilities -> single PUT')
    {
      const fourth = makeFile('fallback.bin', 70 * MiB)
      const ctx = await signedInContext(browser, session)
      const p = await ctx.newPage()
      const t = await instrument(p, { gated: false })
      await p.route(/\/v1\/capabilities$/, (r) => r.fulfill({ status: 404, body: '{"error":"not found"}' }))
      await openFolder(p, top)
      await p.setInputFiles('input[type=file]', fourth.path)
      const done = await until(async () => /Done/.test(await trayText(p)), 120000, 250)
      assert(done, 'the upload completes', await trayText(p))
      assert(t.singlePuts === 1 && t.creates === 0, 'it took the single PUT', `singlePuts=${t.singlePuts} creates=${t.creates}`)
      const f = (await listDir(top)).find((e) => e.name === 'fallback.bin')
      if (f) assert(await contentSha(f.uid) === fourth.sha, 'byte-identical')
      else assert(false, 'fallback.bin exists')
      await ctx.close()
    }

    // ── 5. sign-out discards a parked upload ────────────────────────────────
    console.log('5. sign-out discards a parked upload')
    {
      const fifth = makeFile('parked.bin', 100 * MiB)
      // Its own session: signing out revokes the token it uses.
      const own = await signIn({ bridge: BRIDGE, mailhog: MAILHOG, user: USER, pass: PASS, tenant: TENANT })
      const ctx = await signedInContext(browser, { ...own, tenant: TENANT })
      const p = await ctx.newPage()
      const t = await instrument(p, { gated: true })
      await openFolder(p, top)
      t.gate = (part) => (part === 0 ? 'pass' : 'hold')
      await p.setInputFiles('input[type=file]', fifth.path)
      await until(() => t.finished.has(0), 120000)
      const id = t.created[0]
      await p.reload()
      await p.locator('input[type=file]').waitFor({ state: 'attached', timeout: 30000 })
      assert((await uploadRecords(p)).some((r) => r.uploadId === id), 'parked and remembered')
      await p.click('header button.link:has-text("Sign out")')
      await until(() => t.deleted.includes(id), 10000)
      assert(t.deleted.includes(id), 'sign-out DELETEd the parked session')
      assert(await until(async () => (await sessionOf(id)).status === 404, 10000), 'the server no longer has it')
      await sleep(300)
      assert((await uploadRecords(p)).length === 0, 'nothing is remembered after sign-out')
      await ctx.close()
    }
  } finally {
    await browser.close()
    await fetch(`${BRIDGE}/v1/dirs/${top}`, { method: 'DELETE', headers: H() }).catch(() => {})
  }
}

main()
  .catch((e) => { failed++; console.error('  ✗ crashed:', e) })
  .finally(() => {
    rmSync(work, { recursive: true, force: true })
    console.log(`\npassed ${passed}, failed ${failed}`)
    process.exit(failed ? 1 : 0)
  })
