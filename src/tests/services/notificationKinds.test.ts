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

// F9: the Dashboard printed `share_link_locked` raw, because the label map was a
// copy nobody updated when discussion added the kind. This reads discussion's own
// list, so the next kind added there fails here until it has a label.
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NOTIFICATION_KIND_LABELS, notificationKindLabel } from '@/services/notificationKinds'

const SOURCE = join(__dirname, '..', '..', '..', '..',
  'discussion_threaded_communication', 'src', 'discussion', 'notifications.py')

function discussionKinds(): string[] {
  const src = readFileSync(SOURCE, 'utf8')
  const m = src.match(/^KINDS = \(([\s\S]*?)\)\s*$/m)
  if (!m) throw new Error('KINDS tuple not found in notifications.py')
  const code = m[1].split('\n').map((l) => l.replace(/#.*$/, '')).join('\n')   // drop comments
  return [...code.matchAll(/"([a-z_]+)"/g)].map((x) => x[1])
}

describe('notification kind labels', () => {
  it.skipIf(!existsSync(SOURCE))('labels every kind discussion can send', () => {
    const kinds = discussionKinds()
    expect(kinds.length).toBeGreaterThan(10)
    const missing = kinds.filter((k) => !NOTIFICATION_KIND_LABELS[k])
    expect(missing).toEqual([])
  })

  it('says what a locked share link means', () => {
    expect(notificationKindLabel('share_link_locked')).toBe('⚠ Someone may be guessing codes')
  })

  it('an unknown kind still reads as words, not a key', () => {
    expect(notificationKindLabel('share_new_thing')).toBe('Share new thing')
  })
})
