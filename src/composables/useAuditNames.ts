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

import { ref } from 'vue'
import { fileService } from '@/services/fileService'

/** Shown for an item the viewer cannot open, or that no longer exists. */
export const UNAVAILABLE = '(no longer available)'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_IN_FLIGHT = 6

type Stat = (uid: string) => Promise<{ name: string }>

/**
 * File and folder names for audit entries (F15), resolved in the browser with
 * the viewer's own permissions. audit_service stores no names and must not
 * resolve them itself: its service identity could reveal a name the reader may
 * not see. An item the viewer cannot open, or that is gone, reads
 * "(no longer available)"; a failed request is retried on the next pass.
 *
 * Per instance on purpose: the answers belong to this viewer.
 */
export function useAuditNames(stat: Stat = (uid) => fileService.stat(uid)) {
  // uid -> name, or null when unavailable to this viewer.
  const names = ref<Record<string, string | null>>({})
  const pending = new Set<string>()
  const queue: string[] = []
  let inFlight = 0

  function pump() {
    while (inFlight < MAX_IN_FLIGHT && queue.length) {
      const uid = queue.shift()!
      inFlight += 1
      stat(uid)
        .then((info) => { names.value[uid] = info?.name || UNAVAILABLE })
        .catch((e: { response?: { status?: number } }) => {
          const code = e?.response?.status
          if (code === 403 || code === 404 || code === 410) names.value[uid] = null
          // Anything else (network, 5xx): leave unresolved so a later pass retries.
        })
        .finally(() => {
          pending.delete(uid)
          inFlight -= 1
          pump()
        })
    }
  }

  function resolve(uids: Array<string | null | undefined>) {
    for (const uid of uids) {
      if (!uid || !UUID.test(uid) || uid in names.value || pending.has(uid)) continue
      pending.add(uid)
      queue.push(uid)
    }
    pump()
  }

  /** The name, UNAVAILABLE, or null while unknown. */
  function label(uid: string | null | undefined): string | null {
    if (!uid || !(uid in names.value)) return null
    return names.value[uid] ?? UNAVAILABLE
  }

  return { names, resolve, label }
}
