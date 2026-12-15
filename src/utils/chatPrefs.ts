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
 * Per-conversation conveniences for the research chat, kept in this browser.
 *
 *   webSearch    — the Web search toggle, restored when the chat is reopened.
 *   reportTrail  — the folder the last "Generate report" saved to, so the next
 *                  report from the same chat opens there (several reports from
 *                  one chat usually belong in one place).
 *
 * The folder scope ("Limit to folders") is NOT here: the server keeps that with
 * the conversation. These two are browser conveniences — losing them costs a
 * click, never data — so they live in localStorage, keyed by a HASH of the user
 * (utils/lastTenant.userKey) and the tenant, so the next person at this machine
 * neither inherits them nor can read whose they were. Bounded to the most
 * recently used conversations. Every access is guarded: storage can be absent or
 * throw (private windows, blocked site data), and then nothing is remembered.
 */
import { userKey } from '@/utils/lastTenant'

export interface TrailCrumb {
  uid: string
  name: string
}

export interface ChatPrefs {
  webSearch?: boolean
  /** Folders below Home, outermost first. Empty = Home. */
  reportTrail?: TrailCrumb[]
}

interface Stored extends ChatPrefs {
  at: number
}

const PREFIX = 'fe_chat_prefs:'
/** Conversations remembered per user and tenant; the least recently used go first. */
export const MAX_CONVERSATIONS = 200

function storageKey(user: string, tenant: string): string {
  return `${PREFIX}${userKey(user)}:${tenant || 'default'}`
}

function readAll(key: string): Record<string, Stored> {
  try {
    const raw = window.localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeAll(key: string, all: Record<string, Stored>): void {
  const ids = Object.keys(all)
  if (ids.length > MAX_CONVERSATIONS) {
    ids.sort((a, b) => (all[b].at || 0) - (all[a].at || 0))
    for (const id of ids.slice(MAX_CONVERSATIONS)) delete all[id]
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(all))
  } catch {
    /* storage full or blocked: the convenience is simply not remembered */
  }
}

function validTrail(t: unknown): TrailCrumb[] | undefined {
  if (!Array.isArray(t)) return undefined
  const out = t.filter((c) => c && typeof c.uid === 'string' && c.uid && typeof c.name === 'string')
  return out.length === t.length ? out.map((c) => ({ uid: c.uid, name: c.name })) : undefined
}

export function getChatPrefs(user: string | null | undefined, tenant: string, conversationId: string | null | undefined): ChatPrefs {
  if (!user || !conversationId) return {}
  const got = readAll(storageKey(user, tenant))[conversationId]
  if (!got) return {}
  const out: ChatPrefs = {}
  if (typeof got.webSearch === 'boolean') out.webSearch = got.webSearch
  const trail = validTrail(got.reportTrail)
  if (trail) out.reportTrail = trail
  return out
}

export function setChatPrefs(
  user: string | null | undefined,
  tenant: string,
  conversationId: string | null | undefined,
  patch: ChatPrefs,
): void {
  if (!user || !conversationId) return
  const key = storageKey(user, tenant)
  const all = readAll(key)
  all[conversationId] = { ...(all[conversationId] || {}), ...patch, at: Date.now() }
  writeAll(key, all)
}

/** Forget one conversation (it was deleted). */
export function forgetChatPrefs(user: string | null | undefined, tenant: string, conversationId: string): void {
  if (!user) return
  const key = storageKey(user, tenant)
  const all = readAll(key)
  if (conversationId in all) {
    delete all[conversationId]
    writeAll(key, all)
  }
}
