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

import axios from 'axios'
import apiClient from '@/services/apiClient'
import { fileService } from '@/services/fileService'
import { chunkedUpload, CHUNK_THRESHOLD } from '@/services/chunkedUpload'

/**
 * The largest body one request may carry through the edge (nginx allows 4 GiB
 * on /api/). Above it only the chunked path can deliver the file.
 */
export const SINGLE_PUT_LIMIT = 4 * 1024 * 1024 * 1024

export interface UploadOptions {
  /** The signed-in user: keys the resume record (see chunkedUpload). */
  user?: string | null
  signal?: AbortSignal
}

// Does the server offer chunked uploads? Asked once per page load. Only a
// definite answer is remembered: a network blip must not switch a large upload
// to the single PUT for the rest of the session.
let chunkedSupported: boolean | null = null

async function serverHasChunked(): Promise<boolean> {
  if (chunkedSupported !== null) return chunkedSupported
  try {
    const { data } = await apiClient.get('/v1/capabilities')
    chunkedSupported = data?.uploads?.chunked === true
    return chunkedSupported
  } catch (e) {
    const status = (e as { response?: { status?: number } })?.response?.status
    if (axios.isAxiosError(e) || (e as { isAxiosError?: boolean })?.isAxiosError) {
      // An older bridge has no such route: a definite "no".
      if (status === 404 || status === 405) chunkedSupported = false
    }
    return false
  }
}

export const uploadService = {
  /** Forget the capability answer (tests; a tenant switch to another server). */
  resetCapabilities() {
    chunkedSupported = null
  },

  // Upload a file into a directory.
  //
  // Small files stream the raw bytes to a node's content in one PUT. Files of
  // CHUNK_THRESHOLD or more go as a resumable chunked upload when the server
  // offers one (PROPOSAL_chunked_uploads.md): the file is created, or the
  // same-named file gets its new version, only when every part has arrived.
  //
  // Replace-on-name either way — if a file with this name already exists in the
  // target directory, add a NEW VERSION to it (matching WebDAV's
  // replace-on-path); otherwise create the node. Internal copy/move renames on
  // collision instead; an external add versions. `onProgress` receives 0..100.
  async upload(
    parentUid: string,
    file: File,
    onProgress?: (percent: number) => void,
    opts: UploadOptions = {},
  ): Promise<string> {
    if (file.size >= CHUNK_THRESHOLD && (await serverHasChunked())) {
      const r = await chunkedUpload.upload(parentUid, file, {
        user: opts.user,
        signal: opts.signal,
        onProgress: (sent, total) => {
          if (onProgress) onProgress(total ? Math.floor((sent / total) * 100) : 100)
        },
      })
      return r.uid
    }
    if (file.size > SINGLE_PUT_LIMIT) {
      throw new Error('Files over 4 GB need a server that supports chunked uploads.')
    }
    const uid =
      (await fileService.findChildByName(parentUid, file.name)) ??
      (await fileService.touch(parentUid, file.name))
    await apiClient.put(`/v1/files/${uid}/content`, file, {
      headers: { 'Content-Type': 'application/octet-stream' },
      signal: opts.signal,
      onUploadProgress: (e) => {
        if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100))
      },
    })
    return uid
  },
}
