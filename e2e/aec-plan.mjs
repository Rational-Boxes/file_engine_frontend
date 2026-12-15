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
 * End-to-end: the AEC (Project plan) fence, in a real browser.
 *
 * BCF and 3D model comparison belong to the Project plan in the hosted service,
 * switched per tenant in public.tenants.features. With gating ON this drives the
 * SPA as a Team tenant and then as a Project one:
 *
 *   Team     — the SPA's BCF probe is refused `feature_not_in_plan`; an IFC with
 *              two versions offers no "Compare selected"; a PDF still does.
 *   Project  — BCF answers; the IFC offers "Compare selected" again.
 *
 * NEEDS bcf_service and difference_service running with FILEENGINE_FEATURE_GATING=on
 * (and FILEENGINE_PG_* pointing at the core DB). Switches the tenant's plan with
 * psql and ALWAYS restores `{aec}`. Each switch waits out the services' 60 s cache.
 *
 *   FE_PASS=… AEC_PG_URL=postgresql://postgres:…@localhost:5434/fileengine \
 *     node e2e/aec-plan.mjs
 * Env: FE_PASS, AEC_PG_URL (required); APP_URL, BRIDGE_URL, FE_USER, FE_TENANT,
 * MAILHOG_URL, SAMPLES (difference_service/samples), BROWSER (chromium).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium, firefox } from 'playwright-core'

const APP = process.env.APP_URL || 'http://localhost:3000'
const BRIDGE = process.env.BRIDGE_URL || 'http://localhost:8090'
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025'
const USER = process.env.FE_USER || 'testuser@rationalboxes.com'
const PASS = process.env.FE_PASS
const TENANT = process.env.FE_TENANT || 'default'
const PG_URL = process.env.AEC_PG_URL
const SAMPLES = process.env.SAMPLES || new URL('../../difference_service/samples', import.meta.url).pathname
const BROWSER = process.env.BROWSER || 'chromium'
const ROOT = '00000000-0000-0000-0000-000000000000'
const CACHE_MS = 62_000
if (!PASS || !PG_URL) { console.error('FE_PASS and AEC_PG_URL are required.'); process.exit(1) }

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

function setPlan(aec) {
  // The tenant id is fixed text from the environment, passed as a psql variable.
  // On stdin, because psql substitutes :'t' only in input it reads, never in -c.
  execFileSync('psql', [PG_URL, '-v', 'ON_ERROR_STOP=1', '-v', `t=${TENANT}`, '-q'], {
    input: `UPDATE public.tenants SET features = '${aec ? '{aec}' : '{}'}' WHERE tenant_id = :'t';\n`,
  })
}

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

async function uploadTwo(name, v1, v2) {
  const uid = (await json(await fetch(`${BRIDGE}/v1/dirs/${ROOT}/files`, { method: 'POST',
    headers: H({ 'Content-Type': 'application/json' }), body: JSON.stringify({ name }) }))).uid
  for (const path of [v1, v2]) {
    await sleep(1100) // distinct version timestamps
    const r = await fetch(`${BRIDGE}/v1/files/${uid}/content`, { method: 'PUT',
      headers: H({ 'Content-Type': 'application/octet-stream' }), body: readFileSync(path) })
    if (!r.ok) throw new Error(`upload ${name}: ${r.status}`)
  }
  return uid
}

/** One fresh browser session (capabilities are asked once per session). */
async function session(launcher, files, label, expectAec) {
  console.log(`== ${label}`)
  const browser = await launcher.launch({ headless: true })
  try {
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } })
    await ctx.addInitScript(({ token, exp, tenant }) => {
      localStorage.setItem('fileengine_auth', JSON.stringify({ accessToken: token, refreshToken: '', expiresAt: exp }))
      localStorage.setItem('fileengine_tenant', tenant)
    }, { token, exp: Date.now() + expiresIn * 1000, tenant: TENANT })
    const p = await ctx.newPage()
    const errors = []
    p.on('pageerror', (e) => errors.push(String(e)))
    const bcfProbe = p.waitForResponse((r) => r.url().includes('/bcf/2.1/projects'), { timeout: 30000 })
    await p.goto(`${APP}/files`)
    const probe = await bcfProbe
    const body = await probe.json().catch(() => ({}))
    if (expectAec) {
      assert(probe.status() === 200, `${label}: the SPA's BCF probe is answered (${probe.status()})`)
    } else {
      assert(probe.status() === 403 && body?.detail?.error === 'feature_not_in_plan',
        `${label}: the SPA's BCF probe is refused as not in the plan`, `${probe.status()} ${JSON.stringify(body)}`)
    }

    const compareOffered = async (name) => {
      const row = p.locator('tbody tr', { hasText: name }).first()
      await row.waitFor({ timeout: 30000 })
      await row.getByText(name).click()
      await p.locator('nav.tabs button', { hasText: 'Versions' }).click()
      await p.locator('.v-ts').first().waitFor({ timeout: 15000 })
      await sleep(300)
      const offered = await p.getByRole('button', { name: /Compare selected/ }).count() > 0
      await p.locator('.drawer-head .x').click()
      return offered
    }
    assert(await compareOffered(files.ifc) === expectAec,
      `${label}: an IFC model ${expectAec ? 'offers' : 'does not offer'} "Compare selected"`)
    assert(await compareOffered(files.pdf) === true, `${label}: a PDF still offers "Compare selected"`)
    assert(!errors.length, `${label}: no page errors`, errors.join(' | '))
  } finally {
    await browser.close()
  }
}

async function main() {
  token = await login()
  assert(!!token, 'signed in')
  const stamp = Date.now()
  const files = { ifc: `aec-plan-${stamp}.ifc`, pdf: `aec-plan-${stamp}.pdf` }
  const uids = [
    await uploadTwo(files.ifc, `${SAMPLES}/v1/building-model.ifc`, `${SAMPLES}/v2/building-model.ifc`),
    await uploadTwo(files.pdf, `${SAMPLES}/v1/pdf-blueprint.pdf`, `${SAMPLES}/v2/pdf-blueprint.pdf`),
  ]
  const launcher = { chromium, firefox }[BROWSER]
  try {
    setPlan(false)
    console.log('(Team: waiting out the 60 s plan cache)')
    await sleep(CACHE_MS)
    await session(launcher, files, 'Team', false)
    setPlan(true)
    console.log('(Project: waiting out the 60 s plan cache)')
    await sleep(CACHE_MS)
    await session(launcher, files, 'Project', true)
  } finally {
    setPlan(true)
    for (const uid of uids) await fetch(`${BRIDGE}/v1/files/${uid}`, { method: 'DELETE', headers: H() }).catch(() => {})
  }
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main().catch((e) => { try { setPlan(true) } catch { /* restored below or by hand */ } console.error(e); process.exit(1) })
