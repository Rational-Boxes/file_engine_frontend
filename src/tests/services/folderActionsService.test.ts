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

// Classifier set save (PLAN_security_and_function_gaps.md F1): the PUT carries the
// revision the editor loaded, and a stale one is recognised as a 409
// revision_conflict rather than a generic failure.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock('@/services/folderActionsClient', () => ({ default: client }))

import { folderActionsService, isRevisionConflict } from '@/services/folderActionsService'

beforeEach(() => {
  vi.clearAllMocks()
})

function axiosErr(status: number, data: unknown) {
  return Object.assign(new Error(`status ${status}`), { isAxiosError: true, response: { status, data } })
}

describe('folderActionsService classifier sets', () => {
  it('updateClassifierSet PUTs name, classifiers and revision to the same id', async () => {
    client.put.mockResolvedValue({ data: { id: 'set-1', name: 'n', classifiers: [], revision: 4 } })
    const out = await folderActionsService.updateClassifierSet('set-1',
      { name: 'n', classifiers: [], revision: 3 })
    expect(client.put).toHaveBeenCalledWith('/classifier-sets/set-1',
      { name: 'n', classifiers: [], revision: 3 })
    expect(out.revision).toBe(4)
  })

  it('isRevisionConflict recognises only a 409 revision_conflict', () => {
    expect(isRevisionConflict(axiosErr(409,
      { detail: { code: 'revision_conflict', current_revision: 7 } }))).toBe(true)
    expect(isRevisionConflict(axiosErr(409, { detail: 'something else' }))).toBe(false)
    expect(isRevisionConflict(axiosErr(500,
      { detail: { code: 'revision_conflict' } }))).toBe(false)
    expect(isRevisionConflict(new Error('plain'))).toBe(false)
  })
})
