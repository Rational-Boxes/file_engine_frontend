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

import type { Erasure } from '@/services/fileService'

/**
 * Erasing a file or folder, as the user is told about it (F13).
 *
 * The core destroys its own copy at once; other services then confirm they
 * destroyed what they derived (previews, search text, comments). Each item has
 * its own erasure record, so a folder has one per item. The notice follows them
 * until all are complete, for about three minutes, then says the rest carries
 * on in the background rather than leaving a stale "still to confirm".
 */

export function eraseConfirmMessage(item: { name: string; isDirectory: boolean }): string {
  return item.isDirectory
    ? 'This cannot be undone. This folder and everything inside it — every file, ' +
      'every version, and everything derived from them: previews, extracted text, ' +
      'search results and comments — are destroyed across the whole system. A ' +
      'record that each file existed is kept; their contents are not.'
    : 'This cannot be undone. The file, every version of it, and everything ' +
      'derived from it — previews, extracted text, search results and comments ' +
      '— are destroyed across the whole system. A record that the file existed ' +
      'is kept; its contents are not.'
}

export interface ErasureProgress {
  total: number
  /** Items every service has confirmed. */
  complete: number
  /** Services still to confirm, across the items not yet complete. */
  awaiting: string[]
  /** Gave up waiting; the erasure itself carries on. */
  timedOut: boolean
}

/** The progress implied by the erasure's own start response. */
export function initialProgress(e: Erasure & { erasure_ids?: string[] }): ErasureProgress {
  const total = Math.max(1, e.erasure_ids?.length ?? 1)
  const done = e.state === 'complete'
  return { total, complete: done ? total : 0, awaiting: done ? [] : [...e.awaiting], timedOut: false }
}

export function describeProgress(name: string, isDirectory: boolean, p: ErasureProgress): string {
  const what = isDirectory ? `“${name}” and everything in it` : `“${name}”`
  if (p.complete >= p.total) {
    return isDirectory ? `${what} have been erased.` : `${what} has been erased.`
  }
  if (p.timedOut) {
    return isDirectory
      ? `${what} are gone from FileEngine. The erasure continues in the background: ` +
        `${p.total - p.complete} of ${p.total} items still to be confirmed.`
      : `${what} is gone from FileEngine. The erasure continues in the background: ` +
        `${p.awaiting.length} service(s) have yet to confirm.`
  }
  return isDirectory
    ? `Erasing ${what}: ${p.complete} of ${p.total} items confirmed by every service.`
    : `Erasing ${what}. ${p.awaiting.length} service(s) still to confirm.`
}

export interface TrackOptions {
  status: (erasureId: string) => Promise<Erasure>
  onUpdate: (p: ErasureProgress) => void
  intervalMs?: number
  timeoutMs?: number
  /** Most records checked per tick, so a large folder is not hundreds of requests. */
  batch?: number
}

/** Follow erasures until all are complete or the time is up. Returns stop(). */
export function trackErasure(ids: string[], opts: TrackOptions): () => void {
  const { status, onUpdate, intervalMs = 5_000, timeoutMs = 180_000, batch = 12 } = opts
  const pending = [...new Set(ids.filter(Boolean))]
  const total = Math.max(1, pending.length)
  const awaitingById = new Map<string, string[]>()
  const started = Date.now()
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const snapshot = (timedOut: boolean): ErasureProgress => ({
    total,
    complete: total - pending.length,
    awaiting: [...new Set(pending.flatMap((id) => awaitingById.get(id) ?? []))],
    timedOut,
  })

  async function tick() {
    if (stopped) return
    const round = pending.slice(0, batch)
    const results = await Promise.all(round.map((id) => status(id).then((s) => [id, s] as const, () => null)))
    if (stopped) return
    for (const r of results) {
      if (!r) continue                       // a failed check is retried next time
      const [id, s] = r
      if (s.state === 'complete') pending.splice(pending.indexOf(id), 1)
      else awaitingById.set(id, s.awaiting ?? [])
    }
    // Round-robin: the ones just checked go to the back.
    for (const r of results) {
      if (!r) continue
      const i = pending.indexOf(r[0])
      if (i >= 0) pending.push(...pending.splice(i, 1))
    }
    if (!pending.length) { stopped = true; onUpdate(snapshot(false)); return }
    if (Date.now() - started >= timeoutMs) { stopped = true; onUpdate(snapshot(true)); return }
    onUpdate(snapshot(false))
    timer = setTimeout(tick, intervalMs)
  }

  if (pending.length) timer = setTimeout(tick, intervalMs)
  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
