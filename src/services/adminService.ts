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

import apiClient from '@/services/apiClient'

// The workspace's own stored content (F4), tenant administrators only. Logical
// bytes of every version, as the deployment's usage accounting counts them, so
// this page and the bill agree. Workspaces have no quota, so there is no
// "available" figure. (This used to show the server's cache disk, which every
// workspace shares. The "Trigger sync" call is gone too: the server never acted
// on it, F3.)
export interface StorageClass {
  bytes: number
  files: number
  versions: number
}

export interface StorageUsage {
  active: StorageClass
  deleted: StorageClass
  renditions: StorageClass
  measuredAt: number
}

interface RawStorage {
  active?: Partial<StorageClass>
  deleted?: Partial<StorageClass>
  renditions?: Partial<StorageClass>
  measured_at?: number
}

const cls = (c?: Partial<StorageClass>): StorageClass => ({
  bytes: c?.bytes ?? 0,
  files: c?.files ?? 0,
  versions: c?.versions ?? 0,
})

export const adminService = {
  async storageUsage(): Promise<StorageUsage> {
    const { data } = await apiClient.get<RawStorage>('/v1/storage')
    return {
      active: cls(data?.active),
      deleted: cls(data?.deleted),
      renditions: cls(data?.renditions),
      measuredAt: data?.measured_at ?? 0,
    }
  },
}
