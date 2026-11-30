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

import { defineStore } from 'pinia'
import { discussionService, type Activity, type Notification } from '@/services/discussionService'

// The dashboard's attention + activity feeds (§10a). Refreshed on a ~30s poll
// while the view is focused — poll, not push (the only live channel is the open
// comment panel, §10h). The poll pauses when the tab is hidden and refreshes on
// refocus, so background tabs don't hammer the API.
const POLL_MS = Number(import.meta.env.VITE_DISCUSS_POLL_MS) || 30000

// A new file is created client-side as touch (→ a "created" activity) immediately
// followed by put (→ an "updated" activity), so every new file yields two adjacent
// rows in the feed. Collapse that pair to a single "created" row: drop the
// "updated" that lands within a short window at/after a "created" for the same
// file. A genuine edit made later (outside the window) still shows normally.
const NEW_FILE_COLLAPSE_MS = 120_000

export function collapseNewFileActivity(list: Activity[]): Activity[] {
  const createdTs = new Map<string, number>()
  for (const a of list) {
    if (a.eventType !== 'created') continue
    const t = Date.parse(a.ts)
    if (Number.isNaN(t)) continue
    const prev = createdTs.get(a.fileUid)
    if (prev === undefined || t < prev) createdTs.set(a.fileUid, t)
  }
  return list.filter((a) => {
    if (a.eventType !== 'updated') return true
    const created = createdTs.get(a.fileUid)
    if (created === undefined) return true
    const t = Date.parse(a.ts)
    if (Number.isNaN(t)) return true
    // The put that immediately follows the touch: same file, at/after create, in window.
    return !(t >= created && t - created <= NEW_FILE_COLLAPSE_MS)
  })
}

interface DiscussionState {
  attention: Notification[]
  activity: Activity[]
  loading: boolean
  error: string | null
  _timer: ReturnType<typeof setInterval> | null
  // Bumped on every refresh (poll, visibility or Refresh), so the panels that
  // load on their own (Reviews, Sharing) can follow it (F10).
  refreshCount: number
  _watching: boolean
}

export const useDiscussionStore = defineStore('discussion', {
  state: (): DiscussionState => ({
    attention: [],
    activity: [],
    loading: false,
    error: null,
    _timer: null,
    refreshCount: 0,
    _watching: false,
  }),

  getters: {
    unreadCount: (s) => s.attention.filter((n) => !n.readAt).length,
    // Activity feed with each new file's touch+put pair collapsed to one "created".
    activityFeed: (s): Activity[] => collapseNewFileActivity(s.activity),
  },

  actions: {
    async refresh() {
      this.refreshCount += 1
      this.loading = true
      this.error = null
      try {
        const [attention, activity] = await Promise.all([
          discussionService.attention({ limit: 100 }),
          discussionService.activity({ limit: 100 }),
        ])
        this.attention = attention
        this.activity = activity
      } catch {
        // Secondary surface — degrade quietly (no logout, no throw).
        this.error = 'Could not load your dashboard.'
      } finally {
        this.loading = false
      }
    },

    async markSeen(notificationId: number) {
      const ok = await discussionService.markSeen(notificationId).catch(() => false)
      if (ok) {
        const n = this.attention.find((x) => x.id === notificationId)
        if (n) n.readAt = new Date().toISOString()
      }
    },

    startPolling() {
      if (this._timer) return
      this.refresh()
      this._timer = setInterval(() => {
        if (typeof document === 'undefined' || !document.hidden) this.refresh()
      }, POLL_MS)
      if (!this._watching && typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this._onVisibility)
        this._watching = true
      }
    },

    stopPolling() {
      if (this._timer) {
        clearInterval(this._timer)
        this._timer = null
      }
      if (this._watching && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this._onVisibility)
        this._watching = false
      }
    },

    _onVisibility() {
      if (!document.hidden) this.refresh()
    },
  },
})
