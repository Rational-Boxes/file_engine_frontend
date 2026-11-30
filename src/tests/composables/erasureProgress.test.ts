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

// F13: the erase dialog said "file" for a folder, and the notice it left never
// changed from "N services still to confirm". It now follows the erasure (and,
// for a folder, every item in it) until done, for about three minutes.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { eraseConfirmMessage, trackErasure, describeProgress } from '@/composables/useErasureProgress'

describe('the erase confirmation wording', () => {
  it('a file: the file, its versions and what was derived from it', () => {
    const m = eraseConfirmMessage({ name: 'a.pdf', isDirectory: false })
    expect(m).toMatch(/^This cannot be undone\. The file, every version of it/)
  })
  it('a folder: everything inside it', () => {
    const m = eraseConfirmMessage({ name: 'Plans', isDirectory: true })
    expect(m).toMatch(/^This cannot be undone\. This folder and everything inside it/)
    expect(m).not.toMatch(/The file,/)
  })
})

describe('following an erasure', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('checks every 5 s until every item is complete, then stops', async () => {
    const seen: string[] = []
    let calls = 0
    const status = vi.fn(async (id: string) => {
      calls += 1
      return { erasure_id: id, state: calls >= 3 ? 'complete' : 'initiated', awaiting: calls >= 3 ? [] : ['csai'] } as never
    })
    const stop = trackErasure(['e1'], { status, onUpdate: (p) => seen.push(describeProgress('Doc', false, p)) })
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(seen.at(-1)).toBe('“Doc” has been erased.')
    const n = status.mock.calls.length
    await vi.advanceTimersByTimeAsync(20_000)
    expect(status.mock.calls.length).toBe(n)       // stopped
    stop()
  })

  it('a folder counts its items', async () => {
    const done = new Set<string>()
    const status = vi.fn(async (id: string) => {
      done.add(id)
      return { erasure_id: id, state: id === 'e3' ? 'initiated' : 'complete', awaiting: id === 'e3' ? ['discussion'] : [] } as never
    })
    let last = ''
    trackErasure(['e1', 'e2', 'e3'], { status, onUpdate: (p) => { last = describeProgress('Plans', true, p) } })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(last).toBe('Erasing “Plans” and everything in it: 2 of 3 items confirmed by every service.')
  })

  it('gives up after about three minutes and says it continues in the background', async () => {
    const status = vi.fn(async (id: string) => ({ erasure_id: id, state: 'initiated', awaiting: ['csai'] }) as never)
    let last = ''
    trackErasure(['e1'], { status, onUpdate: (p) => { last = describeProgress('Doc', false, p) } })
    await vi.advanceTimersByTimeAsync(185_000)
    expect(last).toBe('“Doc” is gone from FileEngine. The erasure continues in the background: 1 service(s) have yet to confirm.')
    const n = status.mock.calls.length
    await vi.advanceTimersByTimeAsync(30_000)
    expect(status.mock.calls.length).toBe(n)
  })

  it('a failed check is retried, not reported as done', async () => {
    let n = 0
    const status = vi.fn(async (id: string) => {
      n += 1
      if (n === 1) throw new Error('network')
      return { erasure_id: id, state: 'complete', awaiting: [] } as never
    })
    let last = ''
    trackErasure(['e1'], { status, onUpdate: (p) => { last = describeProgress('Doc', false, p) } })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(last).not.toContain('has been erased')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(last).toBe('“Doc” has been erased.')
  })

  it('checks a large folder a few items at a time', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `e${i}`)
    const status = vi.fn(async (id: string) => ({ erasure_id: id, state: 'initiated', awaiting: ['x'] }) as never)
    trackErasure(ids, { status, onUpdate: () => {} })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(status.mock.calls.length).toBeLessThanOrEqual(12)
  })

  it('stop() ends it', async () => {
    const status = vi.fn(async (id: string) => ({ erasure_id: id, state: 'initiated', awaiting: ['x'] }) as never)
    const stop = trackErasure(['e1'], { status, onUpdate: () => {} })
    stop()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(status).not.toHaveBeenCalled()
  })
})
