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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_CONVERSATIONS, forgetChatPrefs, getChatPrefs, setChatPrefs } from '@/utils/chatPrefs'

const ME = 'me@example.com'
const trail = [{ uid: 'u1', name: 'Projects' }, { uid: 'u2', name: 'Tower' }]

describe('chatPrefs', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => { vi.restoreAllMocks() })

  it('remembers web search and the report folder per conversation', () => {
    setChatPrefs(ME, 't', 'c1', { webSearch: true })
    setChatPrefs(ME, 't', 'c1', { reportTrail: trail })
    setChatPrefs(ME, 't', 'c2', { webSearch: false })
    expect(getChatPrefs(ME, 't', 'c1')).toEqual({ webSearch: true, reportTrail: trail })
    expect(getChatPrefs(ME, 't', 'c2')).toEqual({ webSearch: false })
    expect(getChatPrefs(ME, 't', 'c3')).toEqual({})
  })

  it('keeps users and workspaces apart', () => {
    setChatPrefs(ME, 't', 'c1', { webSearch: true })
    expect(getChatPrefs('someone@else.com', 't', 'c1')).toEqual({})
    expect(getChatPrefs(ME, 'other', 'c1')).toEqual({})
  })

  it('does not store the email address or folder names under a readable user key', () => {
    setChatPrefs(ME, 't', 'c1', { webSearch: true })
    const keys = Object.keys(localStorage)
    expect(keys).toHaveLength(1)
    expect(keys[0]).not.toContain('me@example.com')
  })

  it('needs a user and a conversation id', () => {
    setChatPrefs(null, 't', 'c1', { webSearch: true })
    setChatPrefs(ME, 't', null, { webSearch: true })
    expect(Object.keys(localStorage)).toHaveLength(0)
    expect(getChatPrefs(ME, 't', null)).toEqual({})
  })

  it('forgets a deleted conversation', () => {
    setChatPrefs(ME, 't', 'c1', { webSearch: true })
    forgetChatPrefs(ME, 't', 'c1')
    expect(getChatPrefs(ME, 't', 'c1')).toEqual({})
  })

  it('keeps only the most recently used conversations', () => {
    let now = 1000
    vi.spyOn(Date, 'now').mockImplementation(() => now++)
    for (let i = 0; i <= MAX_CONVERSATIONS; i++) setChatPrefs(ME, 't', `c${i}`, { webSearch: true })
    expect(getChatPrefs(ME, 't', 'c0')).toEqual({}) // the oldest went
    expect(getChatPrefs(ME, 't', `c${MAX_CONVERSATIONS}`)).toEqual({ webSearch: true })
  })

  it('ignores damaged storage instead of failing', () => {
    setChatPrefs(ME, 't', 'c1', { webSearch: true })
    const key = Object.keys(localStorage)[0]
    localStorage.setItem(key, '{not json')
    expect(getChatPrefs(ME, 't', 'c1')).toEqual({})
    localStorage.setItem(key, JSON.stringify({ c1: { reportTrail: [{ nope: 1 }], at: 1 } }))
    expect(getChatPrefs(ME, 't', 'c1')).toEqual({})
  })

  it('remembers nothing, quietly, when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(() => setChatPrefs(ME, 't', 'c1', { webSearch: true })).not.toThrow()
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    expect(getChatPrefs(ME, 't', 'c1')).toEqual({})
  })
})
