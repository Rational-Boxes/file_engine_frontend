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
import { autoDisableProblems, blankRule, incidentOutcome, normaliseRule } from '@/components/security/securityRules'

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

// Phase 2 S5 (PLAN_security_and_function_gaps.md §4): auto_disable now removes
// the person from the workspace. Offered only when the deployment enforces it,
// with its constraints explained, and every incident says what happened.
describe('auto_disable constraints (client-side hint)', () => {
  const ok = { ...blankRule(), id: 'r', category: 'access', action: 'read', outcome: 'ok',
    group_by: 'actor', response: 'auto_disable' }

  it('accepts an actor-grouped rule that is not an auth denial', () => {
    expect(autoDisableProblems(ok)).toEqual([])
    expect(normaliseRule(ok).errors).toEqual([])
  })

  it('needs group by actor', () => {
    expect(autoDisableProblems({ ...ok, group_by: 'source_addr' }).join()).toMatch(/group by.*actor/i)
    expect(normaliseRule({ ...ok, group_by: 'tenant' }).errors.join()).toMatch(/actor/i)
  })

  it('needs scope tenant', () => {
    expect(autoDisableProblems({ ...ok, scope: 'global' } as never).join()).toMatch(/scope/i)
  })

  it('refuses auth rules that count denials, or any outcome', () => {
    expect(autoDisableProblems({ ...ok, category: 'auth', outcome: 'denied' }).join()).toMatch(/sign-in/i)
    expect(autoDisableProblems({ ...ok, category: 'auth', outcome: null }).join()).toMatch(/sign-in/i)
    expect(autoDisableProblems({ ...ok, category: 'auth', outcome: 'ok' })).toEqual([])
  })

  it('does not apply to flag or alert', () => {
    expect(autoDisableProblems({ ...ok, response: 'flag', group_by: 'tenant', category: 'auth', outcome: 'denied' })).toEqual([])
  })
})

describe('incidentOutcome', () => {
  const inc = (action_taken: string, detail: Record<string, unknown> = {}) =>
    ({ action_taken, detail } as never)

  it('puts every auto_disable outcome in words', () => {
    expect(incidentOutcome(inc('disabled', { removed_roles: ['users'] }))).toBe('Removed from workspace')
    expect(incidentOutcome(inc('disable_refused', { refusal: 'last_administrator' })))
      .toBe('Not removed (refused: last_administrator)')
    expect(incidentOutcome(inc('disable_failed', { error: 'http 503' }))).toMatch(/^Not removed \(.*failed/i)
    expect(incidentOutcome(inc('disable_unavailable'))).toMatch(/^Not removed \(.*not enforced/i)
    expect(incidentOutcome(inc('would_disable'))).toBe('Would remove (dry run)')
  })

  it('says when the person was already not a member', () => {
    expect(incidentOutcome(inc('disabled', { suspended: false, reason: 'not_a_member' })))
      .toMatch(/Removed from workspace.*not a member/i)
  })

  it('a refusal without a code still reads as refused', () => {
    expect(incidentOutcome(inc('disable_refused'))).toBe('Not removed (refused: unknown)')
  })

  it('leaves flag and alert readable and unknown values as they are', () => {
    expect(incidentOutcome(inc('flagged'))).toBe('Flagged')
    expect(incidentOutcome(inc('alerted'))).toBe('Alerted')
    expect(incidentOutcome(inc('something_new'))).toBe('something_new')
  })
})

describe('SecurityRulesPanel auto_disable', () => {
  const options = () => Array.from(field('response').querySelectorAll('option')).map((o) => o.value)

  it('hides auto_disable when the deployment does not enforce it', async () => {
    svc.rules.mockResolvedValue({ effective: [], defaults: [], overrides: [],
      capabilities: { auto_disable: false } })
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    expect(options()).toEqual(['flag', 'alert'])
  })

  it('hides it when the server says nothing about capabilities (older audit_service)', async () => {
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    expect(options()).not.toContain('auto_disable')
  })

  it('offers auto_disable when enforced, and explains its constraints when chosen', async () => {
    svc.rules.mockResolvedValue({ effective: [], defaults: [], overrides: [],
      capabilities: { auto_disable: true } })
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    expect(options()).toContain('auto_disable')
    expect($('.auto-disable-hint')).toBeNull()
    await setField('response', 'auto_disable')
    const hint = $('.auto-disable-hint')?.textContent || ''
    expect(hint).toMatch(/removes the person from this workspace/i)
    expect(hint).toMatch(/group by.*actor/i)
    expect(hint).toMatch(/sign-in/i)
  })

  it('will not save an auto_disable rule that breaks the constraints', async () => {
    svc.rules.mockResolvedValue({ effective: [], defaults: [], overrides: [],
      capabilities: { auto_disable: true } })
    await mountPanel()
    button('New rule').click()
    await flushPromises()
    await setField('id', 'lockout')
    await setField('category', 'auth')
    await setField('outcome', 'denied')
    await setField('response', 'auto_disable')
    button('Save').click()
    await flushPromises()
    expect(svc.saveRule).not.toHaveBeenCalled()
    expect($('.err')?.textContent).toMatch(/sign-in/i)
  })

  it('marks an existing auto_disable rule "not enforced" when the deployment cannot enforce it', async () => {
    const r = { ...blankRule(), id: 'old', category: 'access', response: 'auto_disable' }
    svc.rules.mockResolvedValue({ effective: [r], defaults: [], overrides: [],
      capabilities: { auto_disable: false } })
    await mountPanel()
    expect(document.body.textContent).toContain('not enforced')
    // Editing it keeps its response selectable rather than silently changing it.
    button('Edit').click()
    await flushPromises()
    expect(options()).toContain('auto_disable')
  })

  it('shows the incident outcome in words, with the removed roles', async () => {
    svc.incidents.mockResolvedValue([
      { id: 1, ts: '2026-11-29T10:00:00Z', tenant: 'acme', rule_id: 'exfil', group_by: 'actor',
        group_key: 'm@x', actor: 'm@x', severity: 'warn', response: 'auto_disable', match_count: 3,
        window_s: 300, action_taken: 'disabled', dry_run: false, description: null, status: 'open',
        detail: { removed_roles: ['users', 'editors'] } },
      { id: 2, ts: '2026-11-29T10:00:00Z', tenant: 'acme', rule_id: 'exfil', group_by: 'actor',
        group_key: 'a@x', actor: 'a@x', severity: 'warn', response: 'auto_disable', match_count: 3,
        window_s: 300, action_taken: 'disable_refused', dry_run: false, description: null, status: 'open',
        detail: { refusal: 'last_administrator' } },
    ])
    await mountPanel()
    const text = document.body.textContent || ''
    expect(text).toContain('Removed from workspace')
    expect(text).toMatch(/users, editors/)
    expect(text).toContain('Not removed (refused: last_administrator)')
    expect(text).not.toContain('disable_refused')
  })
})

// F14: a switched-off rule vanished (the page listed only what the engine runs),
// and Delete on a built-in answered 404.
describe('SecurityRulesPanel switched-off rules and reset (F14)', () => {
  const rule = (id: string, over: Record<string, unknown> = {}) =>
    ({ ...blankRule(), id, category: 'auth', description: id, ...over })
  const view = (listed: unknown[]) => ({ effective: [], defaults: [], overrides: [], listed,
    capabilities: { auto_disable: true } })
  const row = (id: string) => $$('.list li').find((li) => li.textContent?.includes(id))!
  const rowButton = (id: string, label: string) =>
    Array.from(row(id).querySelectorAll('button')).find((b) => b.textContent?.trim() === label)
  const labels = (id: string) =>
    Array.from(row(id).querySelectorAll('button')).map((b) => b.textContent?.trim())

  it('lists a switched-off rule, greyed, with its switch off', async () => {
    svc.rules.mockResolvedValue(view([
      { rule: rule('bf', { enabled: false }), enabled: false, origin: 'override' }]))
    await mountPanel()
    const li = row('bf')
    expect(li.classList.contains('off')).toBe(true)
    expect((li.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(false)
  })

  it('switching it back on saves it enabled', async () => {
    svc.rules.mockResolvedValue(view([
      { rule: rule('bf', { enabled: false }), enabled: false, origin: 'override' }]))
    await mountPanel()
    const box = row('bf').querySelector('input[type="checkbox"]') as HTMLInputElement
    box.dispatchEvent(new Event('change'))
    await flushPromises()
    expect(svc.saveRule.mock.calls[0][0]).toMatchObject({ id: 'bf', enabled: true })
  })

  it('an override offers "Reset to built-in", a custom rule "Delete", a built-in neither', async () => {
    svc.rules.mockResolvedValue(view([
      { rule: rule('over'), enabled: true, origin: 'override' },
      { rule: rule('mine'), enabled: true, origin: 'custom' },
      { rule: rule('stock'), enabled: true, origin: 'builtin' }]))
    await mountPanel()
    expect(labels('over')).toContain('Reset to built-in')
    expect(labels('over')).not.toContain('Delete')
    expect(labels('mine')).toContain('Delete')
    expect(labels('stock')).not.toContain('Delete')
    expect(labels('stock')).not.toContain('Reset to built-in')
  })

  it('reset calls the same delete and reloads', async () => {
    svc.rules.mockResolvedValue(view([{ rule: rule('over'), enabled: true, origin: 'override' }]))
    svc.deleteRule.mockResolvedValue(undefined)
    await mountPanel()
    rowButton('over', 'Reset to built-in')!.click()
    await flushPromises()
    expect(svc.deleteRule).toHaveBeenCalledWith('over', 'acme')
    expect(svc.rules).toHaveBeenCalledTimes(2)
  })

  it('an older server without "listed" still lists its rules', async () => {
    svc.rules.mockResolvedValue({ effective: [rule('legacy', { enabled: true })], defaults: [], overrides: [] })
    await mountPanel()
    expect(row('legacy')).toBeTruthy()
  })
})
