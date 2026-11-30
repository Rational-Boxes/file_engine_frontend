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

import apiClient, { API_BASE } from '@/services/apiClient'

export interface FileItem {
  uid: string
  name: string
  type: 'file' | 'directory' | 'symlink'
  size: number
  isDirectory: boolean
  // Hidden alternate-format renditions live as children of a file. They never
  // appear in normal listings; hasRenditions lets the UI offer to fetch them.
  renditionCount: number
  hasRenditions: boolean
  // The side-car children themselves, present only when the listing was asked
  // for them (listDirectory({ children: true })). `undefined` means NOT ASKED —
  // which is not the same as "has none", and the difference matters: a caller
  // that treats undefined as empty would decide a file has nothing to show when
  // it simply never enquired.
  children?: SideCarChild[]
  // Soft-deleted. Only ever true in a with-deleted listing (showDeleted); the
  // UI marks these and offers Undelete.
  deleted: boolean
  // Provenance: creation/modification times (UNIX epoch seconds; 0 if unknown)
  // and the users behind them.
  createdAt: number
  modifiedAt: number
  owner: string
  createdBy: string
  modifiedBy: string
}

/** A hidden child of a file, as the listing reports it. What it MEANS — a still
 *  image, a converted PDF, the xeokit geometry — is read from its name by
 *  utils/previewable and services/renditions; the bridge does not interpret it
 *  and neither does this layer. */
export interface SideCarChild {
  uid: string
  name: string
  size: number
  modifiedAt: number
}

export interface NodeInfo {
  uid: string
  name: string
  parent_uid: string
  type: string
  size: number
  owner: string
  version: string
  // ctime/mtime (UNIX epoch seconds), core-derived from the version history.
  created_at?: number
  modified_at?: number
}

interface DirEntry {
  uid: string
  name: string
  type: string
  size: number
  version_count: number
  rendition_count?: number
  has_renditions?: boolean
  deleted?: boolean
  created_at?: number
  modified_at?: number
  owner?: string
  created_by?: string
  modified_by?: string
  children?: Array<{ uid: string; name: string; size?: number; modified_at?: number }>
}

function toItem(e: DirEntry): FileItem {
  const type = (e.type as FileItem['type']) || 'file'
  const renditionCount = e.rendition_count ?? 0
  return {
    uid: e.uid,
    name: e.name,
    type,
    size: e.size ?? 0,
    isDirectory: type === 'directory',
    renditionCount,
    hasRenditions: e.has_renditions ?? renditionCount > 0,
    deleted: e.deleted ?? false,
    createdAt: e.created_at ?? 0,
    modifiedAt: e.modified_at ?? 0,
    owner: e.owner ?? '',
    createdBy: e.created_by ?? '',
    modifiedBy: e.modified_by ?? '',
    // Left undefined when the bridge did not send them, so "not asked" stays
    // distinguishable from "has none".
    children: e.children?.map((c) => ({
      uid: c.uid,
      name: c.name,
      size: c.size ?? 0,
      modifiedAt: c.modified_at ?? 0,
    })),
  }
}

// REST client for the bridge filesystem. The bridge is UID-native, so every
// operation addresses a node by its uid; throws an AxiosError on failure (the
// caller maps it to a user message via errorMessage()).
/** One stored version: its timestamp and who uploaded it. */
export interface VersionEntry {
  version: string
  /** Empty when the core has no record of who uploaded it. */
  revised_by: string
}

/** An erasure, as returned when one is started. */
export interface Erasure {
  erasure_id: string
  /**
   * 'initiated' means the core's copy is destroyed and other services have yet
   * to confirm. Only 'complete' means the obligation has actually been met.
   */
  state: 'initiated' | 'complete' | 'failed'
  /** Services that have not yet confirmed destroying their derived copy. */
  awaiting: string[]
  /**
   * Every erasure this started, the root's included. Erasing a folder erases
   * each item in it, and each has its own record to follow (F13).
   */
  erasure_ids?: string[]
}

export interface ErasureAck {
  participant: string
  acked_at: number
  complied: boolean
  detail: string
}

/** The attestation record — what an auditor is shown. */
export interface ErasureStatus extends Erasure {
  uid: string
  actor: string
  reason: string
  initiated_at: number
  completed_at: number
  acks: ErasureAck[]
}

export const fileService = {
  // List a directory. With `deleted: true` the bridge returns soft-deleted
  // entries too (each carrying `deleted`), for the "show deleted" view — requires
  // the LIST_DELETED permission on the directory.
  // `children: true` asks the bridge to include each entry's side-car children,
  // so the caller can tell what a file can show without a request per file. It
  // costs the bridge a lookup per entry that has any, so it is opt-in: ask for it
  // where the answer is used (the file browser), not in pickers that only need
  // names.
  //
  // The bridge bounds that work and reports `children_complete: false` when it
  // stopped early. Entries beyond the bound come back with no `children` key,
  // which reads as "not asked" — exactly right, since the caller must then fall
  // back to enquiring per file for those.
  async listDirectory(
    uid: string,
    opts?: { deleted?: boolean; children?: boolean },
  ): Promise<FileItem[]> {
    const params: Record<string, string> = {}
    if (opts?.deleted) params.deleted = 'true'
    if (opts?.children) params.children = '1'
    const { data } = await apiClient.get<{ entries: DirEntry[] }>(`/v1/dirs/${uid}`, {
      params: Object.keys(params).length ? params : undefined,
    })
    return (data.entries || []).map(toItem)
  },

  // The uid of a non-directory child of `parentUid` named `name`, or null. Used
  // so re-uploading a file adds a new version to the existing one instead of
  // creating a duplicate (matching WebDAV's replace-on-path semantics).
  async findChildByName(parentUid: string, name: string): Promise<string | null> {
    const items = await this.listDirectory(parentUid)
    const match = items.find((i) => !i.isDirectory && i.name === name)
    return match ? match.uid : null
  },

  // List a file's hidden renditions (alternate-format children) on demand.
  async listRenditions(uid: string): Promise<FileItem[]> {
    const { data } = await apiClient.get<{ entries: DirEntry[] }>(`/v1/files/${uid}/renditions`)
    return (data.entries || []).map(toItem)
  },

  // Create a rendition (a hidden child of `sourceUid`) and write its bytes. A
  // rendition is just a child of a *file* UID (no special RPC — see
  // convert_search_ai/renditions.py), so this is touch(sourceUid, name) + PUT
  // content; the child inherits the source's ACL + cascade-delete. Used for the
  // client-produced `markup` PDF (Phase 7.1). Requires WRITE on the source file.
  // Returns the new child's uid.
  async createRendition(sourceUid: string, name: string, content: Blob): Promise<string> {
    const uid = await this.touch(sourceUid, name)
    await apiClient.put(`/v1/files/${uid}/content`, content, {
      headers: { 'Content-Type': 'application/octet-stream' },
    })
    return uid
  },

  async makeDirectory(parentUid: string, name: string): Promise<string> {
    const { data } = await apiClient.post<{ uid: string }>(`/v1/dirs/${parentUid}`, { name })
    return data.uid
  },

  async touch(parentUid: string, name: string): Promise<string> {
    const { data } = await apiClient.post<{ uid: string }>(`/v1/dirs/${parentUid}/files`, { name })
    return data.uid
  },

  // Create an EMPTY file that actually has content — i.e. a zero-byte first
  // version, not just a node.
  //
  // `touch` alone creates the node and no version: its bytes endpoint 404s,
  // because there is nothing to serve. That is invisible in the file browser
  // (the row appears, size 0) and fatal to anything that fetches the content —
  // the ONLYOFFICE Document Server asks for the bytes before it opens the
  // editor, and a 404 there is a failed open with no useful message. Writing an
  // empty body costs one request and makes "empty" mean a real zero-byte
  // version, which is what creating an empty file over WebDAV does too.
  // Read a file's bytes as text, for the inline editor. Decoded as UTF-8; a file
  // that is not valid UTF-8 comes back with replacement characters rather than
  // throwing, which the editor checks for before it offers to save (saving that
  // back would replace the undecodable bytes with U+FFFD — silent corruption).
  async readText(uid: string): Promise<string> {
    const blob = await this.downloadFile(uid)
    return await blob.text()
  },

  // Write text back as a new version. `text/plain; charset=utf-8` rather than
  // octet-stream: the bytes are known to be text here, and the Blob encodes as
  // UTF-8 regardless of what the browser would infer from a bare string.
  async writeText(uid: string, text: string): Promise<void> {
    await apiClient.put(`/v1/files/${uid}/content`, new Blob([text], { type: 'text/plain' }), {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  },

  async createEmptyFile(parentUid: string, name: string): Promise<string> {
    const uid = await this.touch(parentUid, name)
    await apiClient.put(`/v1/files/${uid}/content`, new Blob([]), {
      headers: { 'Content-Type': 'application/octet-stream' },
    })
    return uid
  },

  async removeFile(uid: string): Promise<void> {
    await apiClient.delete(`/v1/files/${uid}`)
  },

  // Soft-deletes the directory node; the server allows a non-empty directory and
  // hides its subtree by reachability, so no recursive flag is needed.
  async removeDirectory(uid: string): Promise<void> {
    await apiClient.delete(`/v1/dirs/${uid}`)
  },

  // Restore a soft-deleted file (requires the UNDELETE permission).
  async undeleteFile(uid: string): Promise<void> {
    await apiClient.post(`/v1/files/${uid}/undelete`)
  },

  /**
   * Erase a file — "true delete". Irreversible, and NOT what removeFile does.
   *
   * removeFile is a soft delete that undeleteFile reverses. This destroys the
   * content, every version, and everything derived from it across the platform,
   * keeping only the record that the file existed. Requires the ERASE
   * permission, which is never granted by default.
   *
   * Returns the erasure record rather than void, and the distinction matters:
   * the core's own copy is gone when this resolves, but derived data lives in
   * other services and each must confirm destroying its copy before the erasure
   * is complete. `state` is normally 'initiated' with `awaiting` naming who is
   * outstanding. Telling the user "erased" at this point would be a claim the
   * platform cannot yet stand behind.
   */
  async eraseFile(uid: string, opts?: { reason?: string; retainName?: boolean }): Promise<Erasure> {
    const { data } = await apiClient.post(`/v1/files/${uid}/erase`, {
      reason: opts?.reason ?? '',
      // The filename is itself personal data — "Contract_J_Smith.pdf" names
      // someone — so the default is to redact it.
      retain_name: opts?.retainName ?? false,
    })
    return data as Erasure
  },

  /** Progress of an erasure: who has confirmed destroying their copy, and who has not. */
  async erasureStatus(erasureId: string): Promise<ErasureStatus> {
    const { data } = await apiClient.get(`/v1/erasures/${erasureId}`)
    return data as ErasureStatus
  },

  async rename(uid: string, newName: string): Promise<void> {
    await apiClient.post(`/v1/nodes/${uid}/rename`, { new_name: newName })
  },

  // Move a node under a new parent directory (cut + paste). The backend enforces
  // the ACL (delete on the source, write on the destination).
  async move(uid: string, destinationParentUid: string): Promise<void> {
    await apiClient.post(`/v1/nodes/${uid}/move`, { destination_parent_uid: destinationParentUid })
  },

  // Copy a node (tree) under a new parent directory (copy + paste). The backend
  // enforces the ACL (read on the source, write on the destination).
  async copy(uid: string, destinationParentUid: string): Promise<void> {
    await apiClient.post(`/v1/nodes/${uid}/copy`, { destination_parent_uid: destinationParentUid })
  },

  async stat(uid: string): Promise<NodeInfo> {
    const { data } = await apiClient.get<NodeInfo>(`/v1/nodes/${uid}`)
    return data
  },

  /**
   * Buffers the WHOLE file into memory. Kept for callers that genuinely need
   * the bytes in hand (previews, diffing, the PDF viewer) — but **not** for
   * saving a file to disk: see `downloadUrl`, which lets the browser stream.
   */
  async downloadFile(uid: string): Promise<Blob> {
    const { data } = await apiClient.get(`/v1/files/${uid}/content`, { responseType: 'blob' })
    return data as Blob
  },

  /**
   * A URL the browser can navigate to, so the download streams straight to
   * disk instead of through this tab's heap.
   *
   * The indirection exists because a navigation cannot carry an Authorization
   * header. The bridge mints a ticket that is scoped to this one file, expires
   * in seconds, and is refused outright if presented as a bearer token — so the
   * URL landing in history or a proxy log is not a session.
   *
   * Not the session token in a query string: that is long-lived and would be a
   * genuine credential in every log between here and the client.
   */
  async downloadUrl(uid: string): Promise<string> {
    const { data } = await apiClient.post<{ ticket: string }>(
      `/v1/files/${uid}/download-ticket`)
    const q = new URLSearchParams({ ticket: data.ticket })
    return `${API_BASE}/v1/files/${uid}/content?${q.toString()}`
  },

  /**
   * A URL that streams a whole folder tree as one ZIP, by navigation.
   *
   * The bridge writes the archive straight to the socket as it reads each file
   * from the core: nothing is assembled on the server, and — because this is a
   * navigation, not an XHR — nothing is assembled in this tab either. The
   * browser saves it as it arrives.
   *
   * The ticket is an ARCHIVE ticket: scoped to this one folder, seconds-long,
   * honoured only by the archive route, and refused as a bearer. It only has to
   * outlive the click; the transfer that follows is not bounded by it.
   */
  async folderArchiveUrl(uid: string): Promise<string> {
    const { data } = await apiClient.post<{ ticket: string }>(
      `/v1/dirs/${uid}/archive-ticket`)
    const q = new URLSearchParams({ ticket: data.ticket })
    return `${API_BASE}/v1/dirs/${uid}/archive?${q.toString()}`
  },

  /**
   * Where to POST a selection of a folder's items to get them as one ZIP.
   *
   * The uid list goes in the BODY of a plain form submission (a URL cannot
   * hold a few hundred uids), so the browser itself receives and saves the
   * archive. The ticket is minted with the same selection: the bridge refuses
   * an item that is not in the folder here, where the error can still be
   * shown, rather than in the hidden frame the form is submitted into.
   */
  async selectionArchiveAction(folderUid: string, uids: string[]): Promise<string> {
    const { data } = await apiClient.post<{ ticket: string }>(
      `/v1/dirs/${folderUid}/archive-ticket`, { uids })
    const q = new URLSearchParams({ ticket: data.ticket })
    return `${API_BASE}/v1/dirs/${folderUid}/archive?${q.toString()}`
  },

  /**
   * A URL a <video>/<audio> element can stream from, Range requests and all.
   *
   * Like `downloadUrl` the credential has to travel in the URL — a media element
   * cannot set an Authorization header — but a player keeps fetching for the
   * whole viewing, so this asks for a PLAYBACK ticket: the same one-file scope,
   * refused as a session, revoked with the session, but valid for up to 30
   * minutes rather than seconds. A viewing that outlasts it asks again.
   */
  async playbackUrl(uid: string): Promise<string> {
    const { data } = await apiClient.post<{ ticket: string }>(
      `/v1/files/${uid}/playback-ticket`)
    const q = new URLSearchParams({ ticket: data.ticket })
    return `${API_BASE}/v1/files/${uid}/content?${q.toString()}`
  },

  // --- versions ---
  async listVersions(uid: string): Promise<string[]> {
    const { data } = await apiClient.get<{ versions: string[] }>(`/v1/files/${uid}/versions`)
    return data.versions || []
  },

  /**
   * Versions with the user who uploaded each one, newest first.
   *
   * The bridge returns `entries` alongside the older timestamp-only `versions`.
   * Falling back to `versions` keeps this working against a bridge that predates
   * the change, with an empty uploader rather than a wrong one — the SDKs used to
   * fill this field with the CALLING user, which read as fact and never was.
   */
  async listVersionDetails(uid: string): Promise<VersionEntry[]> {
    const { data } = await apiClient.get<{ versions?: string[]; entries?: VersionEntry[] }>(
      `/v1/files/${uid}/versions`,
    )
    if (data.entries?.length) return data.entries
    return (data.versions || []).map((version) => ({ version, revised_by: '' }))
  },

  async getVersion(uid: string, ts: string): Promise<Blob> {
    const { data } = await apiClient.get(`/v1/files/${uid}/versions/${encodeURIComponent(ts)}`, {
      responseType: 'blob',
    })
    return data as Blob
  },

  async restoreVersion(uid: string, ts: string): Promise<string> {
    const { data } = await apiClient.post<{ restored_version: string }>(`/v1/files/${uid}/restore`, {
      version_timestamp: ts,
    })
    return data.restored_version
  },

  async purgeVersions(uid: string, keepCount: number): Promise<void> {
    await apiClient.post(`/v1/files/${uid}/purge`, { keep_count: keepCount })
  },

  // --- metadata ---
  async getMetadata(uid: string): Promise<Record<string, string>> {
    const { data } = await apiClient.get<{ metadata: Record<string, string> }>(
      `/v1/nodes/${uid}/metadata`,
    )
    return data.metadata || {}
  },

  async setMetadata(uid: string, key: string, value: string): Promise<void> {
    await apiClient.put(`/v1/nodes/${uid}/metadata/${encodeURIComponent(key)}`, { value })
  },

  async deleteMetadata(uid: string, key: string): Promise<void> {
    await apiClient.delete(`/v1/nodes/${uid}/metadata/${encodeURIComponent(key)}`)
  },

  // --- permissions / ACL ---
  // Point-check a single permission for a principal (defaults to the requester).
  async checkPermission(
    uid: string,
    opts: { permission: string; user?: string; roles?: string[] },
  ): Promise<boolean> {
    const params: Record<string, string> = { permission: opts.permission }
    if (opts.user) params.user = opts.user
    if (opts.roles?.length) params.roles = opts.roles.join(',')
    const { data } = await apiClient.get<{ has_permission: boolean }>(
      `/v1/nodes/${uid}/permissions`,
      { params },
    )
    return !!data.has_permission
  },

  // `recursive` cascades the grant/revoke to every descendant file and directory
  // (the bridge walks the subtree).
  async grantPermission(
    uid: string,
    body: { principal: string; permission: string; effect?: 'allow' | 'deny'; recursive?: boolean },
  ): Promise<void> {
    await apiClient.post(`/v1/nodes/${uid}/permissions`, body)
  },

  async revokePermission(
    uid: string,
    body: { principal: string; permission: string; effect?: 'allow' | 'deny'; recursive?: boolean },
  ): Promise<void> {
    await apiClient.delete(`/v1/nodes/${uid}/permissions`, { data: body })
  },
}
