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

import type { SecurityRule } from '@/services/securityService'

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
  return { rule, errors }
}
