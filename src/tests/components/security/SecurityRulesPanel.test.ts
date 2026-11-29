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

// S6: a rule saved from the guided form with a field left on "any" used to
// carry '' for action/outcome/then_action. The server kept '', so a blank
// then-action made it a sequence rule waiting for action '' and a blank
// action/outcome matched nothing: the rule was silently dead.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const svc = vi.hoisted(() => ({
  incidents: vi.fn(), setIncidentStatus: vi.fn(), rules: vi.fn(),
  saveRule: vi.fn(), deleteRule: vi.fn(), validate: vi.fn(),
}))
vi.mock('@/services/securityService', async (orig) => ({
  ...(await orig<typeof import('@/services/securityService')>()),
  securityService: svc,
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ tenant: 'acme', user: 'boss' }) }))

import SecurityRulesPanel from '@/components/security/SecurityRulesPanel.vue'
import { blankRule, normaliseRule } from '@/components/security/securityRules'

const $ = (sel: string) => document.querySelector(sel) as HTMLElement | null
const $$ = (sel: string) => Array.from(document.querySelectorAll(sel)) as HTMLElement[]
const button = (text: string) =>
  $$('button').find((b) => b.textContent?.trim().startsWith(text)) as HTMLButtonElement

function field(label: string): HTMLInputElement {
  const l = $$('.rule-modal label').find((x) => x.firstChild?.textContent?.trim() === label)!
  return l.querySelector('input, select') as HTMLInputElement
}
async function setField(label: string, value: string) {
  const el = field(label)
  el.value = value
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'))
  await flushPromises()
}

async function mountPanel() {
  const w = mount(SecurityRulesPanel, { attachTo: document.body })
  await flushPromises()
  return w
}

beforeEach(() => {
  Object.values(svc).forEach((f) => f.mockReset())
  svc.incidents.mockResolvedValue([])
  svc.rules.mockResolvedValue({ effective: [], defaults: [], overrides: [] })
  svc.saveRule.mockResolvedValue(undefined)
  svc.validate.mockResolvedValue({ would_fire: 0, events_examined: 0 })
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('blankRule / normaliseRule', () => {
  it('starts "any" fields as null, never the empty string', () => {
    const r = blankRule()
    expect(r.action).toBeNull()
    expect(r.outcome).toBeNull()
    expect(r.then_action).toBeNull()
    expect(r.distinct).toBeNull()
  })

  it('turns empty and whitespace-only optional fields into null', () => {
    const { rule, errors } = normaliseRule({
      ...blankRule(), id: 'r1', action: '  ', outcome: '', then_action: '\t', distinct: '',
    })
    expect(errors).toEqual([])
    expect(rule.action).toBeNull()
    expect(rule.outcome).toBeNull()
    expect(rule.then_action).toBeNull()
    expect(rule.distinct).toBeNull()
  })

  it('trims a real value rather than dropping it', () => {
    const { rule } = normaliseRule({ ...blankRule(), id: ' r1 ', action: ' login_failed ' })
    expect(rule.action).toBe('login_failed')
    expect(rule.id).toBe('r1')
  })

  it('turns numeric strings (raw DSL) into numbers', () => {
    const { rule, errors } = normaliseRule({
      ...blankRule(), id: 'r1',
      window_s: '600' as unknown as number, threshold: '3' as unknown as number,
      cooldown_s: '60' as unknown as number,
    })
    expect(errors).toEqual([])
    expect(rule.window_s).toBe(600)
    expect(rule.threshold).toBe(3)
    expect(rule.cooldown_s).toBe(60)
  })

  it('refuses an empty, fractional or out-of-range number', () => {
    expect(normaliseRule({ ...blankRule(), id: 'r', window_s: '' as unknown as number }).errors.join())
      .toMatch(/window/i)
    expect(normaliseRule({ ...blankRule(), id: 'r', threshold: 0 }).errors.join()).toMatch(/threshold/i)
    expect(normaliseRule({ ...blankRule(), id: 'r', threshold: 2.5 }).errors.join()).toMatch(/threshold/i)
    expect(normaliseRule({ ...blankRule(), id: 'r', cooldown_s: -1 }).errors.join()).toMatch(/cooldown/i)
  })
})

describe('SecurityRulesPanel', () => {
  it('saves a form rule left on "any" with nulls, not empty strings', async () => {
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    await setField('id', 'brute')
    // Type into action and clear it again: the input now holds ''.
    await setField('action', 'login_failed')
    await setField('action', '')
    button('Save').click()
    await flushPromises()
    expect(svc.saveRule).toHaveBeenCalledTimes(1)
    const sent = svc.saveRule.mock.calls[0][0]
    expect(sent.action).toBeNull()
    expect(sent.outcome).toBeNull()
    expect(sent.then_action).toBeNull()
    expect(sent.distinct).toBeNull()
  })

  it('validates the same normalised rule it would save', async () => {
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    await setField('id', 'brute')
    await setField('then action', '   ')
    button('Validate against history').click()
    await flushPromises()
    expect(svc.validate).toHaveBeenCalledTimes(1)
    const sent = svc.validate.mock.calls[0][0]
    expect(sent.then_action).toBeNull()
    expect(sent.action).toBeNull()
  })

  it('says which span of history the validation replayed', async () => {
    svc.validate.mockResolvedValue({
      would_fire: 3, events_examined: 120, limit: 5000,
      from_ts: '2026-11-20T08:00:00Z', to_ts: '2026-11-29T09:30:00Z',
    })
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    await setField('id', 'brute')
    button('Validate against history').click()
    await flushPromises()
    const text = document.body.textContent || ''
    expect(text).toContain('would fire 3×')
    expect(text).toContain('120 events')
    expect(text).not.toContain('recent events')
    expect(text).toMatch(/2026/)
  })

  it('says plainly when there was no history to replay', async () => {
    svc.validate.mockResolvedValue({ would_fire: 0, events_examined: 0, from_ts: null, to_ts: null })
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    await setField('id', 'brute')
    button('Validate against history').click()
    await flushPromises()
    expect(document.body.textContent).toContain('no matching history')
  })

  it('normalises a raw-DSL rule before saving it', async () => {
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    button('Raw DSL').click()
    await flushPromises()
    const ta = $('textarea.raw-dsl') as HTMLTextAreaElement
    ta.value = JSON.stringify({ ...blankRule(), id: 'raw', outcome: '', threshold: '7' })
    ta.dispatchEvent(new Event('input'))
    await flushPromises()
    button('Save').click()
    await flushPromises()
    const sent = svc.saveRule.mock.calls[0][0]
    expect(sent.outcome).toBeNull()
    expect(sent.threshold).toBe(7)
  })

  it('does not send a rule with an empty threshold, and says why', async () => {
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    await setField('id', 'brute')
    await setField('threshold', '')
    button('Save').click()
    await flushPromises()
    expect($('.err')?.textContent).toMatch(/threshold/i)
    button('Validate against history').click()
    await flushPromises()
    expect(svc.saveRule).not.toHaveBeenCalled()
    expect(svc.validate).not.toHaveBeenCalled()
    expect($('.err')?.textContent).toMatch(/threshold/i)
  })
})
