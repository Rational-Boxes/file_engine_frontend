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

// "Remember this device" in the SPA (ldap_manager SPEC_remember_device.md §10):
// the challenge checkbox, the tenant policy setting, and Profile's device list.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const svc = vi.hoisted(() => ({
  get2faPolicy: vi.fn(),
  save2faPolicy: vi.fn(),
  myDevices: vi.fn(),
  forgetMyDevice: vi.fn(),
  forgetAllMyDevices: vi.fn(),
}))
const auth = vi.hoisted(() => ({
  verify2fa: vi.fn(),
  complete2faEnrollment: vi.fn(),
  begin2faEnrollment: vi.fn(),
  forgetThisDevice: vi.fn(),
  logout: vi.fn(),
}))
const signOut = vi.hoisted(() => vi.fn())

vi.mock('@/services/ldapAdminService', async () => {
  const actual = await vi.importActual<object>('@/services/ldapAdminService')
  return { ...actual, ldapAdminService: svc }
})
vi.mock('@/services/authService', () => ({ authService: auth }))
vi.mock('@/composables/useSignOut', () => ({ useSignOut: () => ({ signOut }) }))
vi.mock('@/components/QrCode.vue', () => ({ default: { template: '<div/>' } }))

import TwoFactorChallenge from '@/components/TwoFactorChallenge.vue'
import TwoFactorPolicyEditor from '@/components/TwoFactorPolicyEditor.vue'
import RememberedDevices from '@/components/RememberedDevices.vue'
import { useAuthStore } from '@/stores/auth'

function challenge(over: Record<string, unknown> = {}) {
  const store = useAuthStore()
  store.mfaChallenge = {
    mfaToken: 'mtok', methods: ['totp'], mustEnroll: false,
    remember: { allowed: true, days: 14 }, ...over,
  } as any
  return store
}
const remember = (w: ReturnType<typeof mount>) => w.find('.remember input[type=checkbox]')

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  auth.verify2fa.mockResolvedValue(undefined)
})

describe('challenge: Remember this device', () => {
  it('is offered, unticked, with the period and the shared-computer warning', async () => {
    challenge()
    const w = mount(TwoFactorChallenge)
    expect(remember(w).exists()).toBe(true)
    expect((remember(w).element as HTMLInputElement).checked).toBe(false)
    expect(w.text()).toContain('Remember this device for 14 days')
    expect(w.text()).toContain("Don't use this on a shared or public computer.")
  })

  it('is absent when the tenant does not allow it', () => {
    challenge({ remember: { allowed: false, days: 14 } })
    expect(remember(mount(TwoFactorChallenge)).exists()).toBe(false)
  })

  it('is never offered for a recovery code', async () => {
    challenge()
    const w = mount(TwoFactorChallenge)
    await w.findAll('.tab').find((b) => b.text() === 'Recovery code')!.trigger('click')
    expect(remember(w).exists()).toBe(false)
  })

  it('sends the choice with the code', async () => {
    challenge()
    const w = mount(TwoFactorChallenge)
    await w.find('input[autocomplete=one-time-code]').setValue('123456')
    await remember(w).setValue(true)
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(auth.verify2fa).toHaveBeenCalledWith('mtok', 'totp', '123456', true)
  })

  it('sends false when left unticked', async () => {
    challenge()
    const w = mount(TwoFactorChallenge)
    await w.find('input[autocomplete=one-time-code]').setValue('123456')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(auth.verify2fa).toHaveBeenCalledWith('mtok', 'totp', '123456', false)
  })

  it('is offered on the mandated enrolment form too', async () => {
    auth.begin2faEnrollment.mockResolvedValue({ secret: 'ABCD', otpauth_uri: 'otpauth://x' })
    auth.complete2faEnrollment.mockResolvedValue({ recovery_codes: ['a'] })
    challenge({ mustEnroll: true })
    const w = mount(TwoFactorChallenge)
    await flushPromises()
    await w.find('input[autocomplete=one-time-code]').setValue('123456')
    await remember(w).setValue(true)
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(auth.complete2faEnrollment).toHaveBeenCalledWith('mtok', '123456', true)
  })
})

function policy(remember: Record<string, unknown> | undefined) {
  return {
    deployment_methods: ['totp', 'email'], allowed_methods: ['totp', 'email'],
    require: false, required_by_deployment: false,
    ...(remember ? { remember_device: remember } : {}),
  }
}
const RP = { allowed: false, days: 14, max_days: 30, default_days: 14, available: true }

describe('tenant policy: Allow members to remember a device', () => {
  it('turns it on with a period, sending both', async () => {
    svc.get2faPolicy.mockResolvedValue(policy(RP))
    svc.save2faPolicy.mockResolvedValue(policy({ ...RP, allowed: true, days: 7 }))
    const w = mount(TwoFactorPolicyEditor)
    await flushPromises()
    await w.find('.remember input[type=checkbox]').setValue(true)
    await w.find('.days input').setValue(7)
    await w.findAll('button').find((b) => b.text() === 'Save policy')!.trigger('click')
    await flushPromises()
    expect(svc.save2faPolicy).toHaveBeenCalledWith(null, false, { allowed: true, days: 7 })
  })

  it('refuses a period outside 1..max_days', async () => {
    svc.get2faPolicy.mockResolvedValue(policy({ ...RP, allowed: true }))
    const w = mount(TwoFactorPolicyEditor)
    await flushPromises()
    await w.find('.days input').setValue(31)
    expect(w.text()).toContain('from 1 to 30')
    const save = w.findAll('button').find((b) => b.text() === 'Save policy')!
    expect(save.attributes('disabled')).toBeDefined()
  })

  it('is disabled without a database, and hidden on an older server', async () => {
    svc.get2faPolicy.mockResolvedValue(policy({ ...RP, available: false }))
    let w = mount(TwoFactorPolicyEditor)
    await flushPromises()
    expect(w.find('.remember input[type=checkbox]').attributes('disabled')).toBeDefined()
    svc.get2faPolicy.mockResolvedValue(policy(undefined))
    w = mount(TwoFactorPolicyEditor)
    await flushPromises()
    expect(w.find('.remember').exists()).toBe(false)
  })
})

const DEV = {
  id: 'd1', tenant: 'acme', label: 'Firefox on Linux', method: 'totp',
  remembered_at: '2026-12-01T00:00:00Z', last_used_at: null, expires_at: '2026-12-15T00:00:00Z',
}

describe('Profile: Remembered devices', () => {
  it('lists devices and forgets one', async () => {
    svc.myDevices.mockResolvedValueOnce([DEV]).mockResolvedValueOnce([])
    svc.forgetMyDevice.mockResolvedValue(undefined)
    const w = mount(RememberedDevices)
    await flushPromises()
    expect(w.text()).toContain('Firefox on Linux')
    expect(w.text()).toContain('acme')
    await w.findAll('button').find((b) => b.text() === 'Forget')!.trigger('click')
    await flushPromises()
    expect(svc.forgetMyDevice).toHaveBeenCalledWith('d1')
    expect(w.text()).toContain('No device is remembered.')
  })

  it('forgets this browser through the bridge', async () => {
    svc.myDevices.mockResolvedValue([])
    auth.forgetThisDevice.mockResolvedValue(1)
    const w = mount(RememberedDevices)
    await flushPromises()
    await w.findAll('button').find((b) => b.text() === 'Forget this device')!.trigger('click')
    await flushPromises()
    expect(auth.forgetThisDevice).toHaveBeenCalled()
    expect(w.text()).toContain('ask for your second factor next time')
  })

  it('signs out and forgets', async () => {
    svc.myDevices.mockResolvedValue([])
    const w = mount(RememberedDevices)
    await flushPromises()
    await w.findAll('button').find((b) => b.text() === 'Sign out and forget this device')!.trigger('click')
    await flushPromises()
    expect(signOut).toHaveBeenCalledWith(true)
  })

  it('does not appear when ldap_manager has no such route', async () => {
    svc.myDevices.mockRejectedValue(new Error('404'))
    const w = mount(RememberedDevices)
    await flushPromises()
    expect(w.find('section').exists()).toBe(false)
  })
})
