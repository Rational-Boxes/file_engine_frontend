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

// Open a PDF for the viewer by byte ranges, so the first page draws before the
// whole file has arrived (design_documents/PDF_RANGE_STREAMING_PLAN.md §3.1).
//
// One request decides the mode. A plain GET of the content is started; its
// headers say how big the file is and how the core reads it (X-Range-Method):
//
//   seek  the core reads only the window asked for (storage v2). For a large
//         file the body is abandoned after the first chunk and PDF.js fetches
//         the rest by Range, through the app's own client, as pages need it.
//   scan  the core reads up to, or all of, the version for every range (older
//         storage). Many small ranges would each cost a whole-file read, so the
//         body that is already arriving is read to the end, exactly as before.
//
// A small file, a missing header (an older bridge) or any surprise also reads
// to the end. Either way the core is asked once for the decision; a scan file
// is never read twice.
//
// The result is a string the viewer takes where it took a blob: URL: either a
// blob: URL (whole file) or an `fe-range:` handle naming an entry held here.
// Release it with releasePdfSource() when the viewer closes.

import apiClient, { API_BASE } from '@/services/apiClient'
import { renditionObjectUrl, revokeRenditionUrl } from '@/services/renditions'
import { tokenStorage } from '@/utils/tokenStorage'

/** Bytes per range request: PDF.js's own default. Measured on dev
 *  (e2e/pdf-streaming.mjs): before showing anything PDF.js walks the whole page
 *  tree, and in a file that is not linearized each page's dictionary sits
 *  between large images, so every one costs a chunk of its own — 512 KiB chunks
 *  pulled half of a 26 MB file before page 1. A seek range costs the core ~7 ms,
 *  so many small requests are the cheaper side of the trade. */
export const RANGE_CHUNK = 64 * 1024
/** Read from the opening request before handing over to ranges: the file's
 *  head (header, a linearized file's first page) without a round trip. */
export const INITIAL_BYTES = 512 * 1024
/** Below this a file is simply read whole: ranges would not save anything. */
export const STREAM_MIN_BYTES = 2 * 1024 * 1024
/** At most this many range requests in flight per document (§6, range storms). */
export const MAX_IN_FLIGHT = 6

export const RANGE_SCHEME = 'fe-range:'

interface Entry {
  uid: string
  length: number
  initial: Uint8Array
}

const entries = new Map<string, Entry>()
let seq = 0

export function isRangeSource(src: string): boolean {
  return typeof src === 'string' && src.startsWith(RANGE_SCHEME)
}

/** The file uid behind a range handle ('' for anything else). */
export function rangeSourceUid(src: string): string {
  return entries.get(src)?.uid ?? ''
}

export function releasePdfSource(src: string): void {
  if (!src) return
  if (isRangeSource(src)) entries.delete(src)
  else revokeRenditionUrl(src)
}

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = {}
  const token = tokenStorage.getAccessToken()
  if (token) h.Authorization = `Bearer ${token}`
  const tenant = tokenStorage.getActiveTenant()
  if (tenant) h['X-Tenant'] = tenant
  return h
}

function contentUrl(uid: string): string {
  return `${API_BASE}/v1/files/${encodeURIComponent(uid)}/content`
}

function concat(parts: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/**
 * A viewer source for PDF `uid`: an `fe-range:` handle when the file is large
 * and stored so ranges are cheap, else a blob: URL of the whole file.
 */
export async function openPdfSource(uid: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(contentUrl(uid), { headers: authHeaders() })
  } catch {
    return renditionObjectUrl(uid, 'application/pdf')
  }
  // Anything but a plain 200 with a body goes through the app's client, which
  // knows what a 401 or a 2FA bounce means.
  if (res.status !== 200 || !res.body) {
    try { await res.body?.cancel() } catch { /* already closed */ }
    return renditionObjectUrl(uid, 'application/pdf')
  }
  const length = Number(res.headers.get('Content-Length') ?? '')
  const method = (res.headers.get('X-Range-Method') ?? '').toLowerCase()
  const ranges = (res.headers.get('Accept-Ranges') ?? '').toLowerCase() === 'bytes'
  const stream = method === 'seek' && ranges && Number.isFinite(length) && length >= STREAM_MIN_BYTES

  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      got += value.length
      if (stream && got >= INITIAL_BYTES) {
        // Enough to start: PDF.js asks for the rest by range.
        try { await reader.cancel() } catch { /* already closed */ }
        const handle = `${RANGE_SCHEME}${++seq}`
        entries.set(handle, { uid, length, initial: concat(parts, got) })
        return handle
      }
    }
  } catch (e) {
    try { await reader.cancel() } catch { /* already closed */ }
    throw e
  }
  if (Number.isFinite(length) && length > 0 && got !== length) {
    throw new Error('The document did not download completely')
  }
  return URL.createObjectURL(new Blob(parts as BlobPart[], { type: 'application/pdf' }))
}

// ── the PDF.js side ──────────────────────────────────────────────────────────

/** The slice of pdfjs's PDFDataRangeTransport this module drives. */
export interface RangeTransportBase {
  onDataRange(begin: number, chunk: Uint8Array): void
  requestDataRange(begin: number, end: number): void
  abort(): void
}
export type RangeTransportCtor = new (
  length: number, initialData: Uint8Array, progressiveDone?: boolean,
) => RangeTransportBase

export interface RangeTransportOptions {
  /** A range could not be fetched (after one retry): the viewer should say so. */
  onError?: (message: string) => void
  /** Test seam: fetch bytes [begin, end) of `uid`. */
  fetchRange?: (uid: string, begin: number, end: number, signal: AbortSignal) => Promise<Uint8Array>
}

async function fetchRangeViaClient(uid: string, begin: number, end: number,
                                   signal: AbortSignal): Promise<Uint8Array> {
  const r = await apiClient.get(`/v1/files/${encodeURIComponent(uid)}/content`, {
    responseType: 'arraybuffer',
    headers: { Range: `bytes=${begin}-${end - 1}` },
    signal,
  })
  const want = end - begin
  const cr = String(r.headers?.['content-range'] ?? '')
  const m = /^bytes (\d+)-(\d+)\//.exec(cr)
  const body = new Uint8Array(r.data as ArrayBuffer)
  if (r.status !== 206 || !m || Number(m[1]) !== begin || body.length !== want) {
    throw new Error(`unexpected range answer ${r.status} ${cr} (${body.length} of ${want} bytes)`)
  }
  return body
}

/**
 * A PDFDataRangeTransport for an `fe-range:` handle, built on the loaded
 * library's own class (so pdfjs stays out of this module's imports). Returns
 * null when the handle is unknown (released, or from an earlier page load).
 */
export function createRangeTransport(
  Base: RangeTransportCtor, handle: string, opts: RangeTransportOptions = {},
): { transport: RangeTransportBase; length: number } | null {
  const entry = entries.get(handle)
  if (!entry) return null
  const fetchRange = opts.fetchRange ?? fetchRangeViaClient
  const controller = new AbortController()
  const queue: { begin: number; end: number }[] = []
  let inFlight = 0
  let failed = false

  class FileEngineRangeTransport extends Base {
    requestDataRange(begin: number, end: number): void {
      queue.push({ begin, end })
      pump()
    }

    abort(): void {
      controller.abort()
      queue.length = 0
    }
  }

  const transport = new FileEngineRangeTransport(entry.length, entry.initial, false)

  async function one(begin: number, end: number): Promise<void> {
    let lastErr: unknown
    for (let attempt = 0; attempt < 2; attempt++) {
      if (controller.signal.aborted) return
      try {
        const chunk = await fetchRange(entry!.uid, begin, end, controller.signal)
        if (!controller.signal.aborted) transport.onDataRange(begin, chunk)
        return
      } catch (e) {
        lastErr = e
      }
    }
    if (controller.signal.aborted || failed) return
    failed = true
    const why = lastErr instanceof Error ? lastErr.message : String(lastErr)
    opts.onError?.(`Lost the connection to the document (${why})`)
  }

  function pump(): void {
    while (!failed && inFlight < MAX_IN_FLIGHT && queue.length) {
      const { begin, end } = queue.shift()!
      inFlight++
      void one(begin, end).finally(() => {
        inFlight--
        pump()
      })
    }
  }

  return { transport, length: entry.length }
}
