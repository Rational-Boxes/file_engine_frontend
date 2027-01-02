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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/services/authService', () => ({
  authService: {
    ldapLogin: vi.fn(),
    verify2fa: vi.fn(),
    send2faCode: vi.fn(),
    whoami: vi.fn(),
    consumeOAuthFragment: vi.fn(),
    logout: vi.fn(),
    oauthRedirect: vi.fn(),
    refresh: vi.fn(),
    listTenants: vi.fn(async () => ({ tenants: [], current: '' })),
  },
}))

vi.mock('@/utils/tokenStorage', () => ({
  tokenStorage: {
    isAuthenticated: vi.fn(() => false),
    getAccessToken: vi.fn(() => 'tok'),
    getTokens: vi.fn(() => null), // null => scheduleRefresh sets no timer in tests
    getActiveTenant: vi.fn(() => null),
    setActiveTenant: vi.fn(),
    getTenants: vi.fn(() => []),
    setTenants: vi.fn(),
    clearTokens: vi.fn(),
  },
}))

const { activeTenantFromHost } = vi.hoisted(() => ({ activeTenantFromHost: vi.fn(() => null as string | null) }))
// Partial mock: the store also reaches for parentCookieDomain via lastTenant,
// and a bare factory would shadow the whole module and drop it.
vi.mock('@/utils/tenantHost', async () => ({
  ...(await vi.importActual<object>('@/utils/tenantHost')),
  activeTenantFromHost,
}))

const { refreshCapabilities } = vi.hoisted(() => ({ refreshCapabilities: vi.fn(async () => {}) }))
vi.mock('@/composables/useCapabilities', () => ({ refreshCapabilities }))
const { uploadSignOut } = vi.hoisted(() => ({ uploadSignOut: vi.fn() }))
vi.mock('@/services/chunkedUpload', () => ({ chunkedUpload: { signOut: uploadSignOut } }))

import { useAuthStore } from '@/stores/auth'
import { authService } from '@/services/authService'

describe('auth store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('ldapLogin stores identity from whoami on success', async () => {
    ;(authService.ldapLogin as any).mockResolvedValue({ kind: 'session' })
    ;(authService.whoami as any).mockResolvedValue({
      user: 'alice',
      tenant: 'default',
      roles: ['editor'],
    })
    const store = useAuthStore()
    const ok = await store.ldapLogin('alice', 'pw')
    expect(ok).toBe(true)
    expect(store.isAuthenticated).toBe(true) // reactive — updates without reload
    expect(store.user).toBe('alice')
    expect(store.accessLevel).toBe('editor')
    expect(store.hasAccessLevel('user')).toBe(true)
    expect(store.hasAccessLevel('admin')).toBe(false)
  })

  it('ldapLogin carries the current subdomain tenant (X-Tenant) into the login', async () => {
    ;(activeTenantFromHost as any).mockReturnValue('acme')
    ;(authService.ldapLogin as any).mockResolvedValue({ kind: 'session' })
    ;(authService.whoami as any).mockResolvedValue({ user: 'a', tenant: 'acme', roles: [] })
    const { tokenStorage } = await import('@/utils/tokenStorage')
    const store = useAuthStore()
    await store.ldapLogin('alice', 'pw')
    expect(authService.ldapLogin).toHaveBeenCalledWith('alice', 'pw', 'acme')
    expect(tokenStorage.setActiveTenant).toHaveBeenCalledWith('acme')
    expect(store.tenant).toBe('acme')
  })

  it('a new session re-detects what the deployment offers', async () => {
    // The first detection may have run signed out and been answered 401 by csai;
    // media (the one flag that starts OFF) then stayed hidden for the session.
    ;(authService.ldapLogin as any).mockResolvedValue({ kind: 'session' })
    ;(authService.whoami as any).mockResolvedValue({ user: 'alice', tenant: 'default', roles: [] })
    await useAuthStore().ldapLogin('alice', 'pw')
    await vi.dynamicImportSettled()
    expect(refreshCapabilities).toHaveBeenCalledTimes(1)
  })

  it('a failed sign-in does not re-detect', async () => {
    ;(authService.ldapLogin as any).mockRejectedValue(new Error('bad'))
    await useAuthStore().ldapLogin('alice', 'bad')
    await vi.dynamicImportSettled()
    expect(refreshCapabilities).not.toHaveBeenCalled()
  })

  it('ldapLogin reports an error on failure', async () => {
    ;(authService.ldapLogin as any).mockRejectedValue(new Error('nope'))
    const store = useAuthStore()
    const ok = await store.ldapLogin('alice', 'bad')
    expect(ok).toBe(false)
    expect(store.error).toBeTruthy()
    expect(store.user).toBeNull()
  })

  it('ldapLogin sets an mfa challenge (not a session) when a second factor is required', async () => {
    ;(authService.ldapLogin as any).mockResolvedValue({
      kind: 'mfa',
      mfaToken: 'mtok',
      methods: ['totp', 'email'],
      mustEnroll: false,
    })
    const store = useAuthStore()
    const ok = await store.ldapLogin('alice', 'pw')
    expect(ok).toBe(false) // not signed in yet
    expect(store.error).toBeNull() // a challenge is not an error
    expect(store.mfaChallenge).toEqual({
      mfaToken: 'mtok',
      methods: ['totp', 'email'],
      mustEnroll: false,
    })
    expect(authService.whoami).not.toHaveBeenCalled()
  })

  it('verify2fa completes the challenge and establishes a session', async () => {
    ;(authService.ldapLogin as any).mockResolvedValue({
      kind: 'mfa', mfaToken: 'mtok', methods: ['totp'], mustEnroll: false,
    })
    ;(authService.verify2fa as any).mockResolvedValue(undefined)
    ;(authService.whoami as any).mockResolvedValue({ user: 'alice', tenant: 'default', roles: ['editor'] })
    const store = useAuthStore()
    await store.ldapLogin('alice', 'pw')
    const ok = await store.verify2fa('totp', '123456')
    expect(ok).toBe(true)
    expect(authService.verify2fa).toHaveBeenCalledWith('mtok', 'totp', '123456', false)
    // mfaChallenge is intentionally NOT cleared here — clearing it would unmount
    // <TwoFactorChallenge> before its emit('done') can trigger navigation. It is
    // cleared by the view (goAfterLogin) after it navigates away.
    expect(store.user).toBe('alice')
    expect(store.isAuthenticated).toBe(true)
  })

  it('verify2fa passes "remember this device" through, and carries the offer from login', async () => {
    ;(authService.ldapLogin as any).mockResolvedValue({
      kind: 'mfa', mfaToken: 'mtok', methods: ['email'], mustEnroll: false,
      remember: { allowed: true, days: 14 },
    })
    ;(authService.verify2fa as any).mockResolvedValue(undefined)
    ;(authService.whoami as any).mockResolvedValue({ user: 'alice', tenant: 'default', roles: [] })
    const store = useAuthStore()
    await store.ldapLogin('alice', 'pw')
    expect(store.mfaChallenge?.remember).toEqual({ allowed: true, days: 14 })
    expect(await store.verify2fa('email', '654321', true)).toBe(true)
    expect(authService.verify2fa).toHaveBeenCalledWith('mtok', 'email', '654321', true)
  })

  it('logout forwards "forget this device" only when asked', async () => {
    ;(authService.logout as any).mockResolvedValue(undefined)
    const store = useAuthStore()
    await store.logout()
    expect(authService.logout).toHaveBeenLastCalledWith(false)
    await store.logout(true)
    expect(authService.logout).toHaveBeenLastCalledWith(true)
  })

  it('logout ends this user\'s chunked uploads BEFORE revoking the token (the DELETEs need it)', async () => {
    const order: string[] = []
    uploadSignOut.mockImplementation(async () => { order.push('uploads') })
    ;(authService.logout as any).mockImplementation(async () => { order.push('revoke') })
    const store = useAuthStore()
    store.user = 'ann@example.com'
    await store.logout()
    expect(uploadSignOut).toHaveBeenCalledWith('ann@example.com')
    expect(order).toEqual(['uploads', 'revoke'])
  })

  it('a failure ending uploads never blocks sign-out', async () => {
    uploadSignOut.mockRejectedValue(new Error('boom'))
    ;(authService.logout as any).mockResolvedValue(undefined)
    const store = useAuthStore()
    store.user = 'ann@example.com'
    await store.logout()
    expect(authService.logout).toHaveBeenCalled()
    expect(store.user).toBeNull()
  })

  it('verify2fa keeps the challenge and reports an error on a wrong code', async () => {
    ;(authService.ldapLogin as any).mockResolvedValue({
      kind: 'mfa', mfaToken: 'mtok', methods: ['totp'], mustEnroll: false,
    })
    ;(authService.verify2fa as any).mockRejectedValue(new Error('invalid'))
    const store = useAuthStore()
    await store.ldapLogin('alice', 'pw')
    const ok = await store.verify2fa('totp', '000000')
    expect(ok).toBe(false)
    expect(store.error).toBeTruthy()
    expect(store.mfaChallenge).not.toBeNull() // still challenging — user can retry
  })

  it('cancelMfa clears the pending challenge', async () => {
    ;(authService.ldapLogin as any).mockResolvedValue({
      kind: 'mfa', mfaToken: 'mtok', methods: ['totp'], mustEnroll: false,
    })
    const store = useAuthStore()
    await store.ldapLogin('alice', 'pw')
    store.cancelMfa()
    expect(store.mfaChallenge).toBeNull()
  })

  it('maps administrators/system_admin to admin level', async () => {
    ;(authService.consumeOAuthFragment as any).mockReturnValue(true)
    ;(authService.whoami as any).mockResolvedValue({
      user: 'root',
      tenant: 'default',
      roles: ['system_admin'],
    })
    const store = useAuthStore()
    const ok = await store.completeOAuth()
    expect(ok).toBe(true)
    expect(store.accessLevel).toBe('admin')
  })

  it('completeOAuth fails when no token is present', async () => {
    ;(authService.consumeOAuthFragment as any).mockReturnValue(false)
    const store = useAuthStore()
    expect(await store.completeOAuth()).toBe(false)
  })

  it('logout clears identity', async () => {
    ;(authService.logout as any).mockResolvedValue(undefined)
    const store = useAuthStore()
    store.user = 'alice'
    await store.logout()
    expect(authService.logout).toHaveBeenCalled()
    expect(store.user).toBeNull()
  })

  it('doRefresh re-mints the token and re-applies identity', async () => {
    ;(authService.refresh as any).mockResolvedValue(undefined)
    ;(authService.whoami as any).mockResolvedValue({
      user: 'alice',
      tenant: 't1',
      roles: ['users'],
    })
    const store = useAuthStore()
    await store.doRefresh()
    expect(authService.refresh).toHaveBeenCalled()
    expect(store.user).toBe('alice')
    expect(store.roles).toEqual(['users'])
  })

  it('doRefresh logs out when the refresh is rejected (revoked session)', async () => {
    ;(authService.refresh as any).mockRejectedValue(new Error('401'))
    ;(authService.logout as any).mockResolvedValue(undefined)
    const store = useAuthStore()
    store.user = 'alice'
    await store.doRefresh()
    expect(authService.logout).toHaveBeenCalled()
    expect(store.user).toBeNull()
  })
})
