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
 * What each notification kind from discussion says on the Dashboard (F9).
 *
 * The list of kinds is discussion's (`KINDS` in notifications.py); a test reads
 * it and fails on any kind missing here, which is how `share_link_locked` came
 * to be printed raw.
 */
export const NOTIFICATION_KIND_LABELS: Record<string, string> = {
  mention: '@ mention',
  reply: 'Reply',
  review_requested: 'Review requested',
  review_acknowledged: 'Review acknowledged',
  review_completed: 'Review completed',
  thread_resolved: 'Thread resolved',
  review_approved: 'Review approved',
  review_rejected: 'Review rejected',
  review_changes_requested: 'Changes requested',
  share_drop_received: 'File dropped',
  share_link_dead: '⚠ Link stopped working',
  share_otp_send_failed: '⚠ Code could not be sent',
  share_first_redemption: 'Link opened',
  // Too many wrong codes on one of the user's links: it locked itself.
  share_link_locked: '⚠ Someone may be guessing codes',
  // Media links: the creator learns the recipient opened and watched the video.
  share_media_opened: '▶ Video opened',
  share_media_completed: '✓ Video watched',
  share_media_popular: '⚠ Video very popular',
  share_media_parked: '⚠ Video paused — too popular',
}

/** The label for a kind; one added server-side reads as words, not a key. */
export function notificationKindLabel(kind: string): string {
  const known = NOTIFICATION_KIND_LABELS[kind]
  if (known) return known
  const words = kind.replace(/[_-]+/g, ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : kind
}
