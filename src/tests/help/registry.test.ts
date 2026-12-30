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

import { describe, it, expect } from 'vitest'
import { allTopics, getTopic, renderTopic, searchTopics } from '@/help'

describe('help registry', () => {
  it('every topic has the frontmatter the UI depends on', async () => {
    // Guard: a registry that loaded no topics would pass the loop vacuously.
    expect(allTopics().length).toBeGreaterThan(5)
    for (const t of allTopics()) {
      expect(t.id, 'id').toBeTruthy()
      expect(t.title, `${t.id}: title`).toBeTruthy()
      expect(t.category, `${t.id}: category`).toBeTruthy()
      expect(t.body.trim(), `${t.id}: body`).not.toBe('')
    }
  })

  it('every `related` id resolves to a real topic', () => {
    // A dangling related id is a dead end in the one place a confused user
    // goes next, and nothing else in the build would catch it.
    const missing: string[] = []
    for (const t of allTopics()) {
      for (const r of t.related) {
        if (!getTopic(r)) missing.push(`${t.id} -> ${r}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('every in-page #topic link resolves too', () => {
    // The pages cross-reference each other as (#topic-id); those are resolved
    // through this same registry, so a rename breaks them silently.
    const missing: string[] = []
    for (const t of allTopics()) {
      for (const m of t.body.matchAll(/\]\(#([a-z0-9-]+)\)/g)) {
        if (!getTopic(m[1])) missing.push(`${t.id} -> #${m[1]}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('ids are unique', () => {
    const ids = allTopics().map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('carries the external share-link page and it renders', () => {
    const t = getTopic('share-links')
    expect(t).toBeDefined()
    expect(renderTopic('share-links')).toContain('<')
  })

  it('covers every user-facing feature that has a UI surface', () => {
    // A feature people can see but cannot look up is a support question waiting
    // to happen, so the list is asserted rather than left to whoever notices.
    for (const id of ['folder-actions', 'comparing', 'share-links', 'media-links']) {
      expect(getTopic(id), id).toBeDefined()
      expect(renderTopic(id), id).toContain('<')
    }
  })

  it('finds the new pages for the words people actually search', () => {
    const wanted: Record<string, string> = {
      // Folder actions — people search for what they want to HAPPEN, not the
      // feature's name.
      automatic: 'folder-actions',
      webhook: 'folder-actions',
      // Comparison — almost nobody types "difference service".
      'what changed': 'comparing',
      diff: 'comparing',
      redline: 'comparing',
      // Video links — people search for the thing, not "media".
      video: 'media-links',
      'who watched': 'media-links',
      embed: 'media-links',
    }
    for (const [query, id] of Object.entries(wanted)) {
      expect(searchTopics(query).map((t) => t.id), `search: ${query}`).toContain(id)
    }
  })

  it('finds the share-link page for the words people actually search', () => {
    // "How do I send this to someone outside?" — the page is useless if the
    // search that leads to it lands on the ACL page instead.
    for (const q of ['outside', 'drop box', 'contractor', 'no account']) {
      const hits = searchTopics(q).map((t) => t.id)
      expect(hits, `search: ${q}`).toContain('share-links')
    }
  })
})

describe('admin-security help: auto_disable (Phase 2 S5)', () => {
  const responses = () => {
    const body = getTopic('admin-security')!.body
    const start = body.indexOf('### Responses')
    const end = body.indexOf('\n## ', start)
    return body.slice(start, end)
  }

  it('no longer says auto_disable does nothing', () => {
    expect(responses()).not.toMatch(/do not rely on it yet/i)
    expect(responses()).not.toMatch(/not actually changed/i)
  })

  it('says what it does', () => {
    const r = responses()
    expect(r).toMatch(/removes the person from this workspace/i)
    expect(r).toMatch(/sessions everywhere/i)
    expect(r).toMatch(/WebDAV/)
    expect(r).toMatch(/MCP/)
    expect(r).toMatch(/API keys/i)
  })

  it('says how to undo it, and where the removed roles are listed', () => {
    const r = responses()
    expect(r).toMatch(/re-invite/i)
    expect(r).toMatch(/re-grant/i)
    expect(r).toMatch(/roles removed/i)
  })

  it('states the constraints and the outcomes an incident can show', () => {
    const r = responses()
    expect(r).toMatch(/group by.*actor/i)
    expect(r).toMatch(/failed sign-ins/i)
    for (const words of ['Removed from workspace', 'Not removed (refused', 'Would remove (dry run)']) {
      expect(r).toContain(words)
    }
  })
})
