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

import type { ReviewRequest } from '@/services/discussionService'

/**
 * One wording for a review's state, used everywhere one is shown (F11).
 *
 * "Request changes" is stored as status `rejected` with outcome `changes` (the
 * rejection is what folder automations listen for), and was shown as "rejected
 * changes". To the person who asked, it is a request for changes.
 */
export function reviewStatusLabel(r: Pick<ReviewRequest, 'status' | 'outcome'>): string {
  if (r.outcome === 'changes' && (r.status === 'rejected' || r.status === 'completed')) {
    return 'Changes requested'
  }
  if (r.status === 'completed' && r.outcome === 'approved') return 'Approved'   // legacy form
  const words: Record<string, string> = {
    requested: 'Requested', acknowledged: 'Acknowledged', approved: 'Approved',
    rejected: 'Rejected', completed: 'Completed', declined: 'Declined',
  }
  return words[r.status] ?? r.status
}
