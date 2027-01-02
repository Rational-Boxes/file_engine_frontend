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
import { uploadService } from '@/services/uploadService'
import { chunkedUpload, UploadCancelled, type ResumeRecord } from '@/services/chunkedUpload'
import { useFileStore } from '@/stores/files'
import { useAuthStore } from '@/stores/auth'
import { errorMessage } from '@/services/apiClient'

export interface UploadItem {
  id: string
  name: string
  status: 'uploading' | 'completed' | 'failed' | 'cancelled'
  progress: number
  error?: string
}

let counter = 0

// Outside the state: an AbortController is not something to make reactive.
const controllers = new Map<string, AbortController>()

export const useUploadStore = defineStore('upload', {
  state: () => ({
    queue: [] as UploadItem[],
    // Large uploads that stopped part-way and can be resumed by selecting the
    // same file into the same folder again (see chunkedUpload).
    interrupted: [] as ResumeRecord[],
  }),

  getters: {
    isUploading: (state) => state.queue.some((u) => u.status === 'uploading'),
    // Mean progress across the current batch (for the aggregate bar).
    overallProgress: (state) => {
      if (!state.queue.length) return 0
      const sum = state.queue.reduce((acc, u) => acc + u.progress, 0)
      return Math.round(sum / state.queue.length)
    },
  },

  actions: {
    // Upload a batch into the directory; refresh the file list once done.
    async uploadFiles(parentUid: string, files: File[]) {
      const fileStore = useFileStore()
      const user = useAuthStore().user
      // Queue the whole batch first, so each can be cancelled before it starts.
      const batch = files.map((file) => {
        const id = `${Date.now()}-${counter++}`
        const item: UploadItem = { id, name: file.name, status: 'uploading', progress: 0 }
        this.queue.push(item)
        controllers.set(id, new AbortController())
        return { file, id }
      })
      for (const { file, id } of batch) {
        // Through the store, so the updates are reactive.
        const item = this.queue.find((u) => u.id === id) as UploadItem
        const ctrl = controllers.get(id) as AbortController
        try {
          if (ctrl.signal.aborted) throw new UploadCancelled()
          await uploadService.upload(
            parentUid,
            file,
            (p) => {
              item.progress = p
            },
            { user, signal: ctrl.signal },
          )
          item.status = 'completed'
          item.progress = 100
        } catch (e) {
          if (e instanceof UploadCancelled || ctrl.signal.aborted) {
            item.status = 'cancelled'
          } else {
            item.status = 'failed'
            item.error = errorMessage(e, 'Upload failed')
          }
        } finally {
          controllers.delete(id)
        }
      }
      this.loadInterrupted()
      await fileStore.load()
    },

    /** Stop one upload. A chunked upload's server session is discarded too. */
    cancel(id: string) {
      controllers.get(id)?.abort()
    },

    loadInterrupted() {
      this.interrupted = chunkedUpload.listInterrupted(useAuthStore().user)
    },

    async discardInterrupted(uploadId: string) {
      await chunkedUpload.discard(useAuthStore().user, uploadId)
      this.loadInterrupted()
    },

    clearFinished() {
      this.queue = this.queue.filter((u) => u.status === 'uploading')
    },
  },
})
