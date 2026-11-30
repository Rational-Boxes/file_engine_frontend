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

import type { ShareStatus } from '@/services/shareService'

/**
 * One word for each share-link state, used everywhere a status is shown (F8).
 * "Locked out", "Blocked" and "Locked" used to name the same state in three
 * places, and the admin badge printed the server's own words ("exhausted").
 * `blocked` is a lockout after too many wrong codes, which lifts on its own.
 */
export const SHARE_STATUS_LABELS: Record<ShareStatus, string> = {
  active: 'Active',
  expired: 'Expired',
  revoked: 'Revoked',
  exhausted: 'Used up',
  blocked: 'Locked',
  not_working: 'Not working',
}

/** The label for a status; a state added server-side reads as words, not a key. */
export function shareStatusLabel(status?: string | null): string {
  if (!status) return 'Unknown'
  const known = (SHARE_STATUS_LABELS as Record<string, string>)[status]
  if (known) return known
  const words = status.replace(/[_-]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
