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

import { describe, it, expect, beforeEach, vi } from 'vitest'

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/services/apiClient', () => ({ default: { get, post } }))

import { adminService } from '@/services/adminService'

describe('adminService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('maps the workspace storage classes (F4)', async () => {
    get.mockResolvedValue({
      data: {
        active: { bytes: 150, files: 2, versions: 3 },
        deleted: { bytes: 20, files: 1, versions: 1 },
        renditions: { bytes: 9, files: 4, versions: 4 },
        measured_at: 1796000000,
      },
    })
    expect(await adminService.storageUsage()).toEqual({
      active: { bytes: 150, files: 2, versions: 3 },
      deleted: { bytes: 20, files: 1, versions: 1 },
      renditions: { bytes: 9, files: 4, versions: 4 },
      measuredAt: 1796000000,
    })
    expect(get).toHaveBeenCalledWith('/v1/storage')
  })

  it('treats a missing class as empty rather than inventing figures', async () => {
    get.mockResolvedValue({ data: { active: { bytes: 5, files: 1, versions: 1 } } })
    const got = await adminService.storageUsage()
    expect(got.deleted).toEqual({ bytes: 0, files: 0, versions: 0 })
    expect(got.renditions).toEqual({ bytes: 0, files: 0, versions: 0 })
  })

  it('has no sync call any more (F3)', () => {
    expect('triggerSync' in adminService).toBe(false)
  })
})
