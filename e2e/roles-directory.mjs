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
 * End-to-end: role administration has ONE source of truth, the directory.
 *
 * The SPA's Tenant administration page writes roles through ldap_manager; the
 * bridge's /v1/roles routes now forward to the same API (they used to write the
 * core's role table, which nothing reads, so a REST-created role answered 201
 * and never appeared anywhere). This drives the page in a real browser and
 * checks every change from the OTHER side:
 *
 *   SPA  -> bridge   a role created / a member added / removed / a role deleted
 *                    in the Roles tab is what the bridge's role routes and the
 *                    ACL editor's role type-ahead (/v1/principals) report;
 *   bridge -> SPA    a role and a membership made through REST show in the
 *                    Roles tab and as a checked box in the user's profile, and
 *                    unchecking it there (Save membership) is seen by REST;
 *   refusals         a reserved name is refused in the page (with the reason)
 *                    and by the bridge (403), and nothing is created.
 *
 * The member is the signed-in admin themselves: always a real member of the
 * tenant, so no access-granted email is sent. Every role it makes is removed
 * again, whatever fails.
 *
 *   FE_PASS=… MAILHOG_URL=http://localhost:18025 node e2e/roles-directory.mjs
 * Env: FE_PASS (required); APP_URL, BRIDGE_URL, FE_USER (a tenant admin),
 * FE_TENANT, MAILHOG_URL, BROWSER (chromium | firefox).
 */
import { chromium, firefox } from 'playwright-core'
import { signIn, signedInContext } from './lib/session.mjs'

const APP = process.env.APP_URL || 'http://localhost:3000'
const BRIDGE = process.env.BRIDGE_URL || 'http://localhost:8090'
const MAILHOG = process.env.MAILHOG_URL || 'http://localhost:8025'
const USER = process.env.FE_USER || 'testuser@rationalboxes.com'
const PASS = process.env.FE_PASS
const TENANT = process.env.FE_TENANT || 'default'
const BROWSER = process.env.BROWSER || 'chromium'
if (!PASS) { console.error('FE_PASS is required.'); process.exit(1) }

let passed = 0
let failed = 0
const assert = (c, m, extra = '') => {
  if (c) { passed++; console.log('  ✓', m) } else { failed++; console.error('  ✗', m, extra) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const stamp = Date.now().toString(36)
const R_SPA = `e2e_spa_${stamp}`       // made in the page
const R_API = `e2e_api_${stamp}`       // made through the bridge

let H = {}
const api = async (method, path, body) => {
  const r = await fetch(`${BRIDGE}${path}`, { method, headers: H,
    body: body === undefined ? undefined : JSON.stringify(body) })
  const t = await r.text()
  let j; try { j = JSON.parse(t) } catch { j = t }
  return { status: r.status, body: j }
}
const bridgeRoles = async () => (await api('GET', '/v1/roles')).body?.roles || []
const bridgeMembers = async (role) => (await api('GET', `/v1/roles/${encodeURIComponent(role)}/users`)).body?.users || []
const bridgeUserRoles = async (uid) =>
  (await api('GET', `/v1/users/${encodeURIComponent(uid)}/roles`)).body?.roles || []
// The directory is read live, but give a just-written change a moment to show.
async function eventually(fn, want, tries = 10) {
  let got
  for (let i = 0; i < tries; i++) { got = await fn(); if (got === want) return true; await sleep(300) }
  return false
}

async function main() {
  const sess = await signIn({ bridge: BRIDGE, mailhog: MAILHOG, user: USER, pass: PASS, tenant: TENANT })
  H = { Authorization: `Bearer ${sess.token}`, 'X-Tenant': TENANT, 'Content-Type': 'application/json' }
  const me = (await api('GET', '/v1/whoami')).body?.user
  if (!me) throw new Error('whoami returned no user')

  const browser = await (BROWSER === 'firefox' ? firefox : chromium).launch({ headless: true })
  const errors = []
  try {
    const ctx = await signedInContext(browser, { ...sess, tenant: TENANT })
    const p = await ctx.newPage()
    p.on('pageerror', (e) => errors.push(String(e)))
    const openRoles = async () => {
      await p.goto(`${APP}/admin/tenant`)
      await p.locator('nav.tabs button', { hasText: 'Roles' }).click()
      await p.locator('section.panel h2', { hasText: 'Roles' }).waitFor({ timeout: 20000 })
    }
    const roleRow = (name) => p.locator('section.panel ul.list li', { has: p.locator('button.rolename', { hasText: name }) })
    const membersList = () => p.locator('.members ul.list li span.grow')

    // ---- SPA -> bridge ---------------------------------------------------
    console.log('== a role made in the page is the one the bridge reports')
    await openRoles()
    await p.locator('input[placeholder="new role name"]').fill(R_SPA)
    await p.getByRole('button', { name: 'Create role' }).click()
    await roleRow(R_SPA).waitFor({ timeout: 15000 })
    assert(true, 'the page lists the role it created')
    assert((await bridgeRoles()).includes(R_SPA), 'GET /v1/roles lists the role made in the page')
    const ahead = (await api('GET', `/v1/principals?types=role&q=${encodeURIComponent(R_SPA)}`)).body?.roles || []
    assert(ahead.includes(R_SPA), "the ACL editor's role type-ahead offers it")

    await roleRow(R_SPA).locator('button.rolename').click()
    await p.locator('.members h3', { hasText: R_SPA }).waitFor({ timeout: 15000 })
    await p.locator('input[placeholder="user email / uid"]').fill(me)
    await p.locator('.members').getByRole('button', { name: 'Add' }).click()
    await membersList().filter({ hasText: me }).first().waitFor({ timeout: 15000 })
    assert(true, 'the page shows the member it added')
    assert((await bridgeMembers(R_SPA)).includes(me), 'GET /v1/roles/{role}/users sees that member')
    const mine = await bridgeUserRoles(me)
    assert(mine.includes(R_SPA), 'GET /v1/users/{user}/roles sees that role', JSON.stringify(mine))
    assert(await roleRow(R_SPA).locator('.muted', { hasText: '1 members' }).count() === 1,
      'the role row counts one member')

    await p.locator('.members ul.list li', { hasText: me }).getByRole('button', { name: 'Remove' }).click()
    await p.locator('.members li.muted', { hasText: 'No members yet.' }).waitFor({ timeout: 15000 })
    assert(await eventually(async () => (await bridgeMembers(R_SPA)).includes(me), false),
      'a member removed in the page is gone for the bridge')

    // ---- bridge -> SPA ---------------------------------------------------
    console.log('== a role and a membership made through REST show in the page')
    const made = await api('POST', '/v1/roles', { role: R_API })
    assert(made.status === 201, 'POST /v1/roles -> 201', JSON.stringify(made))
    const put = await api('PUT', `/v1/roles/${R_API}/users/${encodeURIComponent(me)}`)
    assert(put.status === 204, 'PUT /v1/roles/{role}/users/{me} -> 204', JSON.stringify(put))
    await openRoles()
    await roleRow(R_API).waitFor({ timeout: 15000 })
    assert(await roleRow(R_API).locator('.muted', { hasText: '1 members' }).count() === 1,
      'the page lists the REST-made role with its one member')
    await roleRow(R_API).locator('button.rolename').click()
    await membersList().filter({ hasText: me }).first().waitFor({ timeout: 15000 })
    assert(true, 'its member list shows the REST-made membership')

    console.log("== the user's profile checkbox is the same membership")
    await p.locator('nav.tabs button', { hasText: 'Users' }).click()
    const myRow = p.locator('tr.ur-row', { hasText: me }).first()
    await myRow.waitFor({ timeout: 20000 })
    assert(await myRow.locator('.ur-chip', { hasText: R_API }).count() === 1,
      'the roster shows the role as a chip on my row')
    await myRow.getByRole('button', { name: 'Manage' }).click()
    const box = p.locator('label.up-chk', { hasText: R_API }).locator('input[type="checkbox"]')
    await box.waitFor({ timeout: 15000 })
    assert(await box.isChecked(), 'my profile shows the REST-made role checked')
    await box.uncheck()
    await p.getByRole('button', { name: 'Save membership' }).click()
    assert(await eventually(async () => (await bridgeMembers(R_API)).includes(me), false),
      'unchecking it and saving removes the membership for the bridge')
    await p.keyboard.press('Escape')

    // ---- refusals --------------------------------------------------------
    console.log('== a reserved name is refused on both sides')
    await openRoles()
    await p.locator('input[placeholder="new role name"]').fill('erasure_admin')
    await p.getByRole('button', { name: 'Create role' }).click()
    const err = p.locator('p.err')
    await err.waitFor({ timeout: 15000 })
    assert(/reserved|system role/i.test(await err.innerText()),
      'the page shows why erasure_admin cannot be created', await err.innerText())
    const rest = await api('PUT', `/v1/roles/erasure_admin/users/${encodeURIComponent(me)}`)
    assert(rest.status === 403, 'the bridge refuses an erasure_admin grant (403)', JSON.stringify(rest))
    assert(!(await bridgeUserRoles(me)).includes('erasure_admin'), 'and no erasure_admin role was conferred')
    const bad = await api('POST', '/v1/roles', { role: 'bad/name' })
    assert(bad.status === 400 && /role names/.test(bad.body?.error || ''),
      "an invalid name -> 400 with ldap_manager's reason", JSON.stringify(bad))

    // ---- delete in the page ---------------------------------------------
    console.log('== roles deleted in the page are gone for the bridge')
    for (const r of [R_SPA, R_API]) {
      await roleRow(r).getByRole('button', { name: 'Delete' }).click()
      await roleRow(r).waitFor({ state: 'detached', timeout: 15000 })
    }
    const left = await bridgeRoles()
    assert(!left.includes(R_SPA) && !left.includes(R_API), 'GET /v1/roles no longer lists either role')

    assert(errors.length === 0, 'no uncaught page errors', errors.join(' | '))
  } finally {
    await browser.close()
    // Whatever failed above, leave the directory as it was found.
    for (const r of [R_SPA, R_API]) await api('DELETE', `/v1/roles/${r}`).catch(() => {})
    await api('POST', '/v1/auth/logout').catch(() => {})
  }
}

main()
  .catch((e) => { failed++; console.error('  ✗ aborted:', e.message) })
  .finally(() => {
    console.log(`\nroles e2e: ${passed} passed, ${failed} failed`)
    process.exit(failed ? 1 : 0)
  })
