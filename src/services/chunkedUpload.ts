// Copyright (C) 2027 James Hickman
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

/**
 * Chunked, resumable uploads (file_engine_core
 * design_documents/PROPOSAL_chunked_uploads.md §3, §6).
 *
 * A large file is sent as fixed-size parts to a server-side upload session
 * (`/v1/uploads`). Parts go up a few at a time, each retried on its own, and
 * nothing is visible in the folder until `complete` commits the whole file as
 * one version. A dropped connection therefore costs at most the parts in
 * flight, not the whole transfer.
 *
 * RESUME. The session id is kept in localStorage, per user, under a key made
 * from where the file is going and what the file is (parent, name, size,
 * lastModified). A browser cannot reopen a file by itself, so resuming means
 * the person selects the same file into the same folder again; the uploader
 * then asks the server which parts it already holds and sends only the rest.
 * The user is stored only as a hash (the same one the workspace memory uses),
 * and sign-out clears that user's records.
 */

import axios from 'axios'
import apiClient from '@/services/apiClient'
import { userKey } from '@/utils/lastTenant'

/** Files at or above this size take the chunked path when the server offers it. */
export const CHUNK_THRESHOLD = 64 * 1024 * 1024

const STORE_PREFIX = 'fe_uploads:'
const MAX_RECORDS = 20 // the server's default per-user open-session limit

export class UploadCancelled extends Error {
  constructor() {
    super('Upload cancelled')
    this.name = 'UploadCancelled'
  }
}

/** What is remembered about an unfinished upload, so it can be resumed. */
export interface ResumeRecord {
  uploadId: string
  parentUid: string
  name: string
  size: number
  lastModified: number
  createdAt: number
}

interface Session {
  upload_id: string
  file_uid: string
  part_size: number
  parts: number
  size: number
  state?: string
  received: number[]
}

export interface ChunkedUploadOptions {
  /** Who is uploading; null/undefined means nothing is remembered for resume. */
  user?: string | null
  /** Bytes sent so far (including parts the server already held) and the total. */
  onProgress?: (sent: number, total: number) => void
  signal?: AbortSignal
  concurrency?: number
  /** Retries per part (and for the commit) after the first attempt. */
  maxRetries?: number
  /** Base delay for the exponential back-off, in ms. */
  retryBaseMs?: number
  /** Add a version to a same-named file (the SPA's behaviour), rather than refuse. */
  replace?: boolean
}

export interface ChunkedUploadResult {
  uid: string
  version: string
}

export function resumeKeyFor(parentUid: string, file: File): string {
  return JSON.stringify([parentUid, file.name, file.size, file.lastModified])
}

function keyOfRecord(r: ResumeRecord): string {
  return JSON.stringify([r.parentUid, r.name, r.size, r.lastModified])
}

function storeKey(user: string): string {
  return STORE_PREFIX + userKey(user)
}

function readRecords(user: string): ResumeRecord[] {
  try {
    const raw = localStorage.getItem(storeKey(user))
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((r) => r && typeof r.uploadId === 'string') : []
  } catch {
    return []
  }
}

function writeRecords(user: string, records: ResumeRecord[]): void {
  try {
    if (records.length) localStorage.setItem(storeKey(user), JSON.stringify(records.slice(0, MAX_RECORDS)))
    else localStorage.removeItem(storeKey(user))
  } catch {
    // Storage full or disabled: the upload still works, it just cannot resume.
  }
}

function statusOf(e: unknown): number | undefined {
  return axios.isAxiosError(e) || (e as { isAxiosError?: boolean })?.isAxiosError
    ? (e as { response?: { status?: number } }).response?.status
    : undefined
}

function codeOf(e: unknown): string | undefined {
  const data = (e as { response?: { data?: { code?: unknown } } })?.response?.data
  return typeof data?.code === 'string' ? data.code : undefined
}

/** Worth another try: the transfer failed, or the server said "not now". */
function isTransient(e: unknown): boolean {
  if (!(e as { isAxiosError?: boolean })?.isAxiosError) return false
  const s = statusOf(e)
  if (s === undefined) return (e as { code?: string }).code !== 'ERR_CANCELED'
  return s === 408 || s === 429 || s >= 500
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new UploadCancelled())
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(new UploadCancelled())
      },
      { once: true },
    )
  })
}

// Uploads in flight, so sign-out can end them while the token still works.
const active = new Set<{ ctrl: AbortController; done: Promise<unknown>; uploadId?: string }>()

function partLength(s: Session, i: number): number {
  if (s.size === 0) return 0
  return Math.min(s.part_size, s.size - i * s.part_size)
}

export const chunkedUpload = {
  remember(user: string, record: ResumeRecord): void {
    const k = keyOfRecord(record)
    const rest = readRecords(user).filter((r) => keyOfRecord(r) !== k && r.uploadId !== record.uploadId)
    writeRecords(user, [record, ...rest])
  },

  forget(user: string | null | undefined, uploadId: string): void {
    if (!user) return
    writeRecords(
      user,
      readRecords(user).filter((r) => r.uploadId !== uploadId),
    )
  },

  /** Unfinished uploads this user could resume by selecting the file again. */
  listInterrupted(user: string | null | undefined): ResumeRecord[] {
    return user ? readRecords(user) : []
  },

  /** Sign-out: forget this user's unfinished uploads on this browser. */
  clearUser(user: string | null | undefined): void {
    if (user) writeRecords(user, [])
  },

  /** Discard an unfinished upload: the server's session and the local record. */
  async discard(user: string | null | undefined, uploadId: string): Promise<void> {
    try {
      await apiClient.delete(`/v1/uploads/${uploadId}`)
    } catch {
      // Already gone (expired, committed) is the outcome we wanted anyway.
    }
    this.forget(user, uploadId)
  },

  /**
   * Sign-out: end this user's uploads while the token is still good. Uploads in
   * flight are cancelled (which discards their sessions), remembered sessions
   * are discarded on the server — each holds a disk reservation until it
   * expires — and the records are forgotten. Bounded: an unresponsive server
   * must not hold the sign-out, and the sessions expire on their own anyway.
   */
  async signOut(user: string | null | undefined, waitMs = 2000): Promise<void> {
    if (!user) return
    const waits: Promise<unknown>[] = []
    const owned = new Set<string>()
    for (const a of active) {
      if (a.uploadId) owned.add(a.uploadId) // its own cancel discards it
      a.ctrl.abort()
      waits.push(a.done.catch(() => undefined))
    }
    for (const r of readRecords(user)) {
      if (owned.has(r.uploadId)) continue
      waits.push(apiClient.delete(`/v1/uploads/${r.uploadId}`).catch(() => undefined))
    }
    this.clearUser(user)
    await Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, waitMs))])
    this.clearUser(user) // a cancelled upload may have re-written its record meanwhile
  },

  upload(parentUid: string, file: File, opts: ChunkedUploadOptions = {}): Promise<ChunkedUploadResult> {
    // Our own controller, following the caller's, so sign-out can cancel too.
    const ctrl = new AbortController()
    if (opts.signal?.aborted) ctrl.abort()
    else opts.signal?.addEventListener('abort', () => ctrl.abort(), { once: true })
    const entry: { ctrl: AbortController; done: Promise<unknown>; uploadId?: string } = {
      ctrl,
      done: Promise.resolve(),
    }
    const done = this.run(parentUid, file, { ...opts, signal: ctrl.signal }, (id) => {
      entry.uploadId = id
    })
    entry.done = done
    active.add(entry)
    const untrack = () => active.delete(entry)
    done.then(untrack, untrack)
    return done
  },

  async run(
    parentUid: string,
    file: File,
    opts: ChunkedUploadOptions,
    onSession: (uploadId: string) => void = () => {},
  ): Promise<ChunkedUploadResult> {
    const {
      user,
      onProgress,
      signal,
      concurrency = 3,
      maxRetries = 5,
      retryBaseMs = 1000,
      replace = true,
    } = opts
    const checkCancelled = () => {
      if (signal?.aborted) throw new UploadCancelled()
    }

    // With retries, and every wait cancellable.
    const withRetry = async <T>(fn: () => Promise<T>): Promise<T> => {
      for (let attempt = 0; ; attempt++) {
        checkCancelled()
        try {
          return await fn()
        } catch (e) {
          if (signal?.aborted) throw new UploadCancelled()
          if (!isTransient(e) || attempt >= maxRetries) throw e
          const delay = retryBaseMs * 2 ** attempt * (0.5 + Math.random() / 2)
          await sleep(Math.min(delay, 30000), signal)
        }
      }
    }

    // 1. A session: the one remembered for this exact file, or a new one.
    let session: Session | null = null
    const wanted = resumeKeyFor(parentUid, file)
    const prior = user ? readRecords(user).find((r) => keyOfRecord(r) === wanted) : undefined
    if (prior) {
      try {
        const { data } = await withRetry(() => apiClient.get<Session>(`/v1/uploads/${prior.uploadId}`))
        if (data.size === file.size && data.upload_id === prior.uploadId) session = data
        else this.forget(user, prior.uploadId)
      } catch (e) {
        if (e instanceof UploadCancelled) throw e
        const s = statusOf(e)
        if (s === 404 || s === 403 || s === 410) this.forget(user, prior.uploadId)
        else throw e
      }
    }
    if (!session) {
      const { data } = await withRetry(() =>
        apiClient.post<Session>('/v1/uploads', { parent: parentUid, name: file.name, size: file.size, replace }),
      )
      session = data
      if (user) {
        this.remember(user, {
          uploadId: data.upload_id,
          parentUid,
          name: file.name,
          size: file.size,
          lastModified: file.lastModified,
          createdAt: Date.now(),
        })
      }
    }
    const s = session
    const id = s.upload_id
    onSession(id)

    // Progress: parts the server holds count in full; in-flight parts by bytes sent.
    const inFlight = new Map<number, number>()
    let doneBytes = 0
    let reported = 0
    const report = () => {
      let sent = doneBytes
      for (const v of inFlight.values()) sent += v
      sent = Math.min(Math.max(sent, reported), s.size)
      reported = sent
      onProgress?.(sent, s.size)
    }

    const sendPart = async (i: number) => {
      const len = partLength(s, i)
      const blob = file.slice(i * s.part_size, i * s.part_size + len)
      await withRetry(async () => {
        inFlight.set(i, 0)
        try {
          return await apiClient.put(`/v1/uploads/${id}/parts/${i}`, blob, {
            headers: { 'Content-Type': 'application/octet-stream' },
            signal,
            onUploadProgress: (e) => {
              inFlight.set(i, Math.min(e.loaded ?? 0, len))
              report()
            },
          })
        } finally {
          inFlight.delete(i)
        }
      })
      doneBytes += len
      report()
    }

    const sendAll = async (missing: number[]) => {
      const queue = [...missing]
      let failure: unknown = null
      const worker = async () => {
        while (queue.length && !failure) {
          const i = queue.shift() as number
          try {
            await sendPart(i)
          } catch (e) {
            failure = failure ?? e
          }
        }
      }
      await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, worker))
      if (failure) throw failure
    }

    const missingFrom = (received: number[]) => {
      const have = new Set(received)
      const out: number[] = []
      for (let i = 0; i < s.parts; i++) if (!have.has(i)) out.push(i)
      return out
    }

    try {
      const initial = new Set(s.received ?? [])
      for (const i of initial) doneBytes += partLength(s, i)
      report()
      await sendAll(missingFrom(s.received ?? []))

      // 2. Commit. A "missing parts" conflict means the server lost track of
      // something we believed sent: ask it once, send what it lacks, try again.
      let resent = false
      for (;;) {
        checkCancelled()
        try {
          const { data } = await withRetry(() =>
            apiClient.post<{ uid: string; version: string }>(`/v1/uploads/${id}/complete`, { replace }),
          )
          this.forget(user, id)
          return { uid: data.uid, version: data.version }
        } catch (e) {
          if (e instanceof UploadCancelled) throw e
          const st = statusOf(e)
          if (st === 409 && codeOf(e) === 'conflict' && !resent) {
            resent = true
            const { data } = await withRetry(() => apiClient.get<Session>(`/v1/uploads/${id}`))
            await sendAll(missingFrom(data.received ?? []))
            continue
          }
          // Anything the server refused outright can never commit: forget it.
          if (st !== undefined && st >= 400 && st < 500 && st !== 408 && st !== 429) this.forget(user, id)
          throw e
        }
      }
    } catch (e) {
      if (e instanceof UploadCancelled || signal?.aborted) {
        await this.discard(user, id)
        throw new UploadCancelled()
      }
      // A session that no longer exists cannot be resumed.
      if (statusOf(e) === 404) this.forget(user, id)
      throw e
    }
  },
}
