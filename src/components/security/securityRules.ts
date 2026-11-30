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

import type { Incident, SecurityRule } from '@/services/securityService'

/** The optional match fields. "any" is null; the empty string is NOT "any" to
 *  the server: a '' action or outcome matches nothing, and a '' then-action
 *  turns the rule into a sequence waiting for an action called ''. Rules saved
 *  from the form with a field on "any" were silently dead that way (S6). */
const OPTIONAL_TEXT = ['action', 'outcome', 'then_action', 'distinct'] as const

/** [field, label, minimum] for the whole-number fields. */
const NUMERIC: [keyof SecurityRule, string, number][] = [
  ['window_s', 'window (s)', 1],
  ['threshold', 'threshold', 1],
  ['cooldown_s', 'cooldown (s)', 0],
]

export function blankRule(): SecurityRule {
  return {
    id: '', description: '', category: 'auth', group_by: 'actor', window_s: 300, threshold: 5,
    action: null, outcome: null, then_action: null, distinct: null,
    severity: 'warn', response: 'flag', dry_run: false, cooldown_s: 300, enabled: true,
  }
}

/**
 * The rule exactly as it should reach the server, for Save AND Validate alike
 * (validating something other than what gets saved would make the count a lie).
 * Blank or whitespace-only optional fields become null; numbers typed into the
 * raw DSL as strings become numbers. A number that is missing or out of range
 * is reported in `errors` and the caller sends nothing.
 */
export function normaliseRule(input: SecurityRule): { rule: SecurityRule; errors: string[] } {
  const rule: SecurityRule = { ...input, id: String(input.id ?? '').trim() }
  const errors: string[] = []
  for (const k of OPTIONAL_TEXT) {
    const v = input[k]
    const s = v === null || v === undefined ? '' : String(v).trim()
    rule[k] = s === '' ? null : s
  }
  for (const [k, label, min] of NUMERIC) {
    const raw = input[k] as unknown
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
    if (!Number.isInteger(n) || n < min) {
      errors.push(`${label} must be a whole number of at least ${min}`)
    } else {
      ;(rule as unknown as Record<string, unknown>)[k] = n
    }
  }
  errors.push(...autoDisableProblems(rule))
  return { rule, errors }
}

/** The constraints audit_service enforces on auto_disable (Phase 2 S5 §3),
 *  shown before the server refuses. auto_disable removes the incident's
 *  group key from this workspace, so that must be a person; and an auth rule
 *  counting denials is refused because there the "actor" is the account
 *  being guessed at — the victim. */
export function autoDisableProblems(rule: SecurityRule): string[] {
  if (rule.response !== 'auto_disable') return []
  const out: string[] = []
  if (rule.group_by !== 'actor') out.push('auto_disable needs group by = actor')
  if (rule.scope && rule.scope !== 'tenant') out.push('auto_disable needs scope = tenant')
  if (rule.category === 'auth' && (rule.outcome === null || rule.outcome === undefined || rule.outcome === 'denied')) {
    out.push('auto_disable cannot be used on failed sign-ins (category auth, outcome denied or any): the person counted there is the one being attacked')
  }
  return out
}

/** An incident's action, in words. */
export function incidentOutcome(inc: Pick<Incident, 'action_taken' | 'detail'>): string {
  const d = (inc.detail ?? {}) as Record<string, unknown>
  switch (inc.action_taken) {
    case 'disabled':
      return d.reason === 'not_a_member' ? 'Removed from workspace (was already not a member)' : 'Removed from workspace'
    case 'disable_refused':
      return `Not removed (refused: ${String(d.refusal || 'unknown')})`
    case 'disable_failed':
      return 'Not removed (the removal failed)'
    case 'disable_unavailable':
      return 'Not removed (auto_disable is not enforced on this deployment)'
    case 'disable_pending':
      return 'Removal in progress'
    case 'would_disable':
      return 'Would remove (dry run)'
    case 'flagged':
      return 'Flagged'
    case 'alerted':
      return 'Alerted'
    default:
      return inc.action_taken
  }
}

/** The roles an auto_disable removed, if any (what to re-grant to undo it). */
export function removedRoles(inc: Pick<Incident, 'detail'>): string[] {
  const r = (inc.detail ?? {} as Record<string, unknown>).removed_roles
  return Array.isArray(r) ? r.map(String) : []
}

/** An ISO instant as a datetime-local input value, in the browser's zone. */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** What the Audit tab is opened with from an incident. */
export interface AuditJump {
  actor?: string
  source_addr?: string
  from?: string
  to?: string
}

/**
 * The audit search that shows an incident's own events (F16): the rule's
 * grouping field and value, over the rule's window ending when it fired. A
 * source-address incident used to search for an ACTOR named like the address.
 */
export function incidentAuditFilter(inc: Pick<Incident, 'ts' | 'group_by' | 'group_key' | 'actor' | 'window_s'>): AuditJump {
  const out: AuditJump = {}
  if (inc.group_by === 'actor') out.actor = inc.group_key || inc.actor || undefined
  else if (inc.group_by === 'source_addr') out.source_addr = inc.group_key || undefined
  const end = new Date(inc.ts)
  if (!Number.isNaN(end.getTime())) {
    const start = new Date(end.getTime() - Math.max(0, inc.window_s || 0) * 1000)
    out.from = isoToLocalInput(start.toISOString())
    out.to = isoToLocalInput(end.toISOString())
  }
  return out
}
