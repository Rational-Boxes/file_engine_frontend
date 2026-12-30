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

// Seeded fuzzing of resolveFolderPath over random parent graphs: chains,
// dangling parents, self-loops and longer cycles, hostile names. Property:
// it always settles, never asks the server more than MAX_DEPTH (64) times for
// one path, and — on an acyclic tree — gives the same answer cached or not.

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { rng, iterations, where, anyString } from './prng'

const { stat } = vi.hoisted(() => ({ stat: vi.fn() }))
vi.mock('@/services/fileService', () => ({ fileService: { stat } }))

import { resolveFolderPath, forgetFolderPaths } from '@/utils/folderPath'

const ROOT = '00000000-0000-0000-0000-000000000000'
const N = iterations(0.25)
type Node = { name: string; parent_uid: string }

function expected(tree: Record<string, Node>, uid: string): { path: string; cyclic: boolean } {
  const names: string[] = []
  const seen = new Set<string>()
  let cur = uid
  let cyclic = false
  for (let i = 0; cur && cur !== ROOT && i < 64; i++) {
    if (seen.has(cur)) cyclic = true
    seen.add(cur)
    const n = tree[cur]
    if (!n) return { path: uid, cyclic }
    names.unshift(n.name)
    cur = n.parent_uid || ROOT
  }
  if (cur && cur !== ROOT) cyclic = true
  return { path: names.length ? '/' + names.join('/') : '/', cyclic }
}

beforeEach(() => { forgetFolderPaths(); stat.mockReset() })

describe('fuzz: resolveFolderPath over random parent graphs', () => {
  it('settles within the depth bound and agrees with a direct walk', async () => {
    const r = rng()
    for (let g = 0; g < N; g++) {
      const size = r.int(1, 12)
      const ids = Array.from({ length: size }, (_, k) => `node-${g}-${k}`)
      const tree: Record<string, Node> = {}
      const withCycles = r.bool(0.3)
      ids.forEach((id, k) => {
        const parent = withCycles
          ? r.pick([ROOT, id, ...ids, 'missing-uid', ''])
          : r.pick([ROOT, ...ids.slice(0, k), ...(r.bool(0.1) ? ['missing-uid'] : [])])
        tree[id] = { name: r.bool(0.7) ? r.string(12) || 'n' : anyString(r).slice(0, 200), parent_uid: parent }
      })
      stat.mockImplementation(async (uid: string) => {
        const n = tree[uid]
        if (!n) throw new Error('not found')
        return { uid, name: n.name, parent_uid: n.parent_uid, type: 'directory' }
      })
      for (const id of [...ids].sort(() => r.next() - 0.5)) {
        const msg = where('resolveFolderPath', g, { id, tree })
        const want = expected(tree, id)
        stat.mockClear()
        forgetFolderPaths()
        const fresh = await resolveFolderPath(id)
        expect(stat.mock.calls.length, msg).toBeLessThanOrEqual(64)
        expect(typeof fresh, msg).toBe('string')
        if (!want.cyclic) expect(fresh, msg).toBe(want.path)
        else expect(fresh === id || fresh.startsWith('/'), msg).toBe(true)
      }
      // Now with a warm cache, resolving in a random order.
      forgetFolderPaths()
      for (const id of [...ids].sort(() => r.next() - 0.5)) {
        const want = expected(tree, id)
        stat.mockClear()
        const warm = await resolveFolderPath(id)
        const msg = where('resolveFolderPath/cached', g, { id, tree })
        expect(stat.mock.calls.length, msg).toBeLessThanOrEqual(64)
        if (!want.cyclic) expect(warm, msg).toBe(want.path)
      }
    }
  })

  it('out-of-range uids: empty, root, hostile strings', async () => {
    stat.mockRejectedValue(new Error('not found'))
    expect(await resolveFolderPath('')).toBe('')
    expect(await resolveFolderPath(ROOT)).toBe('/')
    for (const u of ['../..', '%2e%2e', '\0', 'x'.repeat(100_000), '\ud800', '/etc/passwd']) {
      expect(await resolveFolderPath(u)).toBe(u)                 // unreachable -> the uid, not a path
    }
  })
})
