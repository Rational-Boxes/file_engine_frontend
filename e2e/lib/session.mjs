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
 * Sign-in for the live E2E scripts: a bridge session for the fixture user,
 * through the email second factor (read from MailHog) when the user is
 * enrolled or the tenant requires it, and a browser context that starts
 * already signed in with it.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const json = async (r) => { const t = await r.text(); try { return JSON.parse(t) } catch { return t } }

async function mailhogCode(mailhog) {
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    const raw = (await json(await fetch(`${mailhog}/api/v2/messages`)))?.items?.[0]?.Content?.Body || ''
    const code = (raw.replace(/=\r?\n/g, '').match(/\b(\d{6})\b/) || [])[1]
    if (code) return code
  }
  return ''
}

/** -> { token, expiresIn } for user/pass in tenant. Throws when sign-in fails. */
export async function signIn({ bridge, mailhog, user, pass, tenant }) {
  const basic = Buffer.from(`${user}:${pass}`).toString('base64')
  const first = await json(await fetch(`${bridge}/v1/auth/token`, { method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'X-Tenant': tenant } }))
  if (first?.token) return { token: first.token, expiresIn: first.expires_in || 900 }
  if (!first?.mfa_token) throw new Error(`sign-in refused: ${JSON.stringify(first)}`)
  const J = { 'Content-Type': 'application/json' }
  await fetch(`${mailhog}/api/v1/messages`, { method: 'DELETE' }).catch(() => {})
  await fetch(`${bridge}/v1/auth/2fa`, { method: 'POST', headers: J,
    body: JSON.stringify({ mfa_token: first.mfa_token, action: 'send', method: 'email' }) })
  const code = await mailhogCode(mailhog)
  if (!code) throw new Error(`no email 2FA code arrived at ${mailhog}`)
  const done = await json(await fetch(`${bridge}/v1/auth/2fa`, { method: 'POST', headers: J,
    body: JSON.stringify({ mfa_token: first.mfa_token, method: 'email', code }) }))
  if (!done?.token) throw new Error(`second factor refused: ${JSON.stringify(done)}`)
  return { token: done.token, expiresIn: done.expires_in || 900 }
}

/** A browser context whose SPA starts signed in as the given session. */
export async function signedInContext(browser, { token, expiresIn, tenant }) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
  await ctx.addInitScript(({ token, exp, tenant }) => {
    localStorage.setItem('fileengine_auth', JSON.stringify({ accessToken: token, refreshToken: '', expiresAt: exp }))
    localStorage.setItem('fileengine_tenant', tenant)
  }, { token, exp: Date.now() + expiresIn * 1000, tenant })
  return ctx
}
