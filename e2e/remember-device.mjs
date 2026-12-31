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
 * Remember this device, end to end in a real browser against the live dev stack
 * (ldap_manager SPEC_remember_device.md §10, §13):
 *
 *   - the challenge offers the checkbox only when the tenant allows it, unticked,
 *     with the period, and never for a recovery code;
 *   - a remembered browser signs in on its password alone; the cookie is
 *     HttpOnly, Secure, SameSite=Strict, scoped to /api/v1/auth/, an opaque
 *     43-character value, and invisible to page script;
 *   - Profile lists it; Forget this device, Sign out and forget, and Forget make
 *     the browser ask again; an ordinary sign-out does not;
 *   - the admin sees the member's count, and turning the policy off in the editor
 *     forgets every device and removes the checkbox.
 *
 * The tenant's 2FA policy is put back as it was found.
 *
 *   FE_PASS=… MAILHOG_URL=http://localhost:18025 node e2e/remember-device.mjs
 */
import { chromium, firefox } from 'playwright-core'
import { signIn } from './lib/session.mjs'

const APP = process.env.APP_URL || 'http://localhost:3000'
const BRIDGE = process.env.BRIDGE_URL || 'http://localhost:8090'
const LDAPMGR = process.env.LDAPMGR_URL || 'http://localhost:8093'
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025'
const USER = process.env.FE_USER || 'testuser@rationalboxes.com'
const PASS = process.env.FE_PASS
const TENANT = process.env.FE_TENANT || 'default'
const BROWSER = process.env.BROWSER || 'chromium'
const DAYS = 3
if (!PASS) { console.error('FE_PASS is required.'); process.exit(1) }

let passed = 0
let failed = 0
const assert = (c, m, extra = '') => {
  if (c) { passed++; console.log('  ✓', m) } else { failed++; console.error('  ✗', m, extra) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let H = {}
const lm = async (method, path, body) => {
  const r = await fetch(`${LDAPMGR}${path}`, { method, headers: H,
    body: body === undefined ? undefined : JSON.stringify(body) })
  const t = await r.text()
  let j; try { j = JSON.parse(t) } catch { j = t }
  return { status: r.status, body: j }
}
const myDevices = async () => (await lm('GET', '/v1/me/2fa/devices')).body?.devices || []

async function mailhogCode() {
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    const msgs = (await (await fetch(`${MAILHOG}/api/v2/messages`)).json())?.items || []
    const raw = msgs[0]?.Content?.Body || ''
    const code = (raw.replace(/=\r?\n/g, '').match(/\b(\d{6})\b/) || [])[1]
    if (code) return code
  }
  return ''
}

const DV = '__Secure-dv'
const dvCookie = async (ctx) => (await ctx.cookies(APP)).find((c) => c.name === DV)
  ?? (await ctx.cookies(`${APP}/api/v1/auth/token`)).find((c) => c.name === DV)

/** Password step in the page. -> 'challenge' | 'session' */
async function passwordStep(page) {
  await page.goto(`${APP}/login`)
  await page.fill('input[autocomplete=username]', USER)
  await page.fill('input[autocomplete=current-password]', PASS)
  await page.click('button[type=submit]')
  const which = await Promise.race([
    page.waitForSelector('.mfa', { timeout: 15000 }).then(() => 'challenge'),
    page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 }).then(() => 'session'),
  ]).catch(() => 'neither')
  return which
}

/** Finish the challenge with an emailed code, ticking Remember if asked. */
async function emailStep(page, remember) {
  const tab = page.locator('.tab', { hasText: 'Email' })
  if (await tab.count()) await tab.click()
  await fetch(`${MAILHOG}/api/v1/messages`, { method: 'DELETE' }).catch(() => {})
  // "Email me a code" the first time; once sent, the form offers "Resend code".
  const send = page.locator('button', { hasText: 'Email me a code' })
  await (await send.count() ? send : page.locator('button', { hasText: 'Resend code' })).click()
  await page.locator('input[autocomplete=one-time-code]').waitFor({ timeout: 10000 })
  const code = await mailhogCode()
  await page.fill('input[autocomplete=one-time-code]', code)
  if (remember) await page.check('.remember input[type=checkbox]')
  await page.click('button[type=submit]')
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 })
}

async function signOutViaNav(page) {
  await page.click('header button.link:has-text("Sign out")')
  await page.waitForURL((u) => u.pathname.startsWith('/login'), { timeout: 15000 })
}

let original = null
async function main() {
  const s = await signIn({ bridge: BRIDGE, mailhog: MAILHOG, user: USER, pass: PASS, tenant: TENANT })
  H = { Authorization: `Bearer ${s.token}`, 'X-Tenant': TENANT, 'Content-Type': 'application/json' }
  const pol = await lm('GET', '/v1/admin/2fa-policy')
  if (pol.status !== 200 || !pol.body.remember_device) throw new Error(`policy: ${JSON.stringify(pol)}`)
  original = pol.body
  console.log(`setup (${BROWSER}, tenant ${TENANT})`)
  assert((await lm('PUT', '/v1/admin/2fa-policy', { allowed_methods: original.allowed_methods,
    require: original.require, remember_device: true, remember_days: DAYS })).status === 200,
  `policy allows remembering for ${DAYS} days`)
  await lm('DELETE', '/v1/me/2fa/devices')

  const browser = await (BROWSER === 'firefox' ? firefox : chromium).launch()
  try {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
    const page = await ctx.newPage()

    console.log('1. the challenge offers it')
    assert(await passwordStep(page) === 'challenge', 'a fresh browser gets the challenge')
    const box = page.locator('.remember input[type=checkbox]')
    await page.locator('.tab', { hasText: 'Email' }).click().catch(() => {})
    await page.click('text=Email me a code')
    assert(await box.waitFor({ timeout: 10000 }).then(() => true, () => false), 'the checkbox is shown')
    assert(!(await box.isChecked()), 'and unticked')
    const label = await page.locator('.remember').innerText()
    assert(label.includes(`Remember this device for ${DAYS} days`), 'with the period', label)
    assert(label.includes("Don't use this on a shared or public computer."), 'with the warning')
    await page.locator('.tab', { hasText: 'Recovery code' }).click()
    assert(await page.locator('.remember').count() === 0, 'never for a recovery code')

    console.log('2. remembering')
    await emailStep(page, true)
    assert(true, 'verified and signed in')
    const c = await dvCookie(ctx)
    assert(!!c, 'the device cookie was set')
    assert(c?.httpOnly === true, 'HttpOnly')
    assert(c?.secure === true, 'Secure')
    assert(c?.sameSite === 'Strict', 'SameSite=Strict', c?.sameSite)
    assert(c?.path === '/api/v1/auth/', 'Path=/api/v1/auth/', c?.path)
    assert(/^[A-Za-z0-9_-]{43}$/.test(c?.value || ''), 'an opaque 43-character value')
    const ttl = (c?.expires ?? 0) - Date.now() / 1000
    assert(ttl > (DAYS - 0.1) * 86400 && ttl <= DAYS * 86400 + 60, 'expiring with the period', ttl)
    const seen = await page.evaluate(() => document.cookie)
    assert(!seen.includes(DV), 'page script cannot see it')
    const ls = await page.evaluate(() => JSON.stringify(localStorage))
    assert(!ls.includes(c?.value || '@@'), 'nor is it in localStorage')
    const devs = await myDevices()
    assert(devs.length === 1 && devs[0].tenant === TENANT, 'ldap_manager lists one device here', JSON.stringify(devs))

    console.log('3. an ordinary sign-out keeps it')
    await signOutViaNav(page)
    assert(!!(await dvCookie(ctx)), 'the cookie survives sign-out')
    assert(await passwordStep(page) === 'session', 'the password alone signs in')

    console.log('4. Profile lists it')
    await page.goto(`${APP}/profile`)
    const card = page.locator('section.card', { hasText: 'Remembered devices' })
    await card.waitFor({ timeout: 15000 })
    await card.locator('li').first().waitFor({ timeout: 10000 })
    assert(await card.locator('li').count() === 1, 'one device listed')
    const row = await card.locator('li').first().innerText()
    assert(row.includes(TENANT) && row.includes(devs[0]?.label || '@@'), 'with its label and workspace', row)

    console.log('5. Forget this device')
    await card.getByRole('button', { name: 'Forget this device', exact: true }).click()
    await card.locator('text=ask for your second factor next time').waitFor({ timeout: 10000 })
    assert(true, 'it says so')
    assert(await card.locator('li').count() === 0, 'and the list is empty')
    assert(!(await dvCookie(ctx)), 'the cookie is cleared')
    await signOutViaNav(page)
    assert(await passwordStep(page) === 'challenge', 'the next sign-in asks again')

    console.log('6. Sign out and forget this device')
    await emailStep(page, true)
    assert((await myDevices()).length === 1, 'remembered again')
    await page.goto(`${APP}/profile`)
    await card.locator('li').first().waitFor({ timeout: 10000 })
    await card.getByRole('button', { name: 'Sign out and forget this device', exact: true }).click()
    await page.waitForURL((u) => u.pathname.startsWith('/login'), { timeout: 15000 })
    assert(true, 'signed out')
    assert((await myDevices()).length === 0, 'and forgotten')
    assert(await passwordStep(page) === 'challenge', 'the next sign-in asks again')

    console.log('7. Forget (one row) from the list')
    await emailStep(page, true)
    await page.goto(`${APP}/profile`)
    await card.locator('li').first().waitFor({ timeout: 10000 })
    await card.locator('li').first().getByRole('button', { name: 'Forget', exact: true }).click()
    await card.locator('text=No device is remembered.').waitFor({ timeout: 10000 })
    assert((await myDevices()).length === 0, 'forgotten')

    console.log('8. the administrator')
    await page.click('header button.link:has-text("Sign out")').catch(() => {})
    await page.waitForURL((u) => u.pathname.startsWith('/login'), { timeout: 15000 })
    assert(await passwordStep(page) === 'challenge', 'asks again after Forget')
    await emailStep(page, true)
    await page.goto(`${APP}/admin/tenant`)
    await page.locator('tr.ur-row', { hasText: USER }).first().click()
    const modal = page.locator('text=Remembered devices').first()
    await modal.waitFor({ timeout: 15000 })
    const body = await page.locator('body').innerText()
    assert(/in this workspace:\s*1\./.test(body), 'the profile shows the member has 1')
    await page.keyboard.press('Escape')
    await page.locator('nav.tabs button', { hasText: 'Two-factor' }).click()
    const on = page.locator('.remember input[type=checkbox]')
    await on.waitFor({ timeout: 15000 })
    assert(await on.isChecked(), 'the editor shows it allowed')
    assert(await page.locator('.days input').inputValue() === String(DAYS), `for ${DAYS} days`)
    await on.uncheck()
    await page.locator('button', { hasText: 'Save policy' }).click()
    await page.locator('text=Saved ✓').waitFor({ timeout: 10000 })
    assert(true, 'turned off and saved')
    assert((await myDevices()).length === 0, 'every device in the workspace was forgotten')

    console.log('9. off means no offer')
    await page.click('header button.link:has-text("Sign out")')
    await page.waitForURL((u) => u.pathname.startsWith('/login'), { timeout: 15000 })
    assert(await passwordStep(page) === 'challenge', 'the remembered browser is asked again')
    assert(await page.locator('.remember').count() === 0, 'no checkbox on the authenticator step')
    await page.locator('.tab', { hasText: 'Email' }).click()
    await page.click('text=Email me a code')
    await page.locator('input[autocomplete=one-time-code]').waitFor({ timeout: 10000 })
    assert(await page.locator('.remember').count() === 0, 'nor on the email step')
    await ctx.close()
  } finally {
    await browser.close()
  }
}

main()
  .catch((e) => { failed++; console.error('  ✗ crashed:', e.message) })
  .finally(async () => {
    if (original) {
      const r = original.remember_device
      await lm('PUT', '/v1/admin/2fa-policy', { allowed_methods: original.allowed_methods,
        require: original.require, remember_device: r.allowed, remember_days: r.days })
      await lm('DELETE', '/v1/me/2fa/devices')
    }
    console.log(`\n${passed} passed, ${failed} failed`)
    process.exit(failed ? 1 : 0)
  })
