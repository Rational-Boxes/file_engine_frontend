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

import discussionClient from '@/services/discussionClient'

// Typed client for the discussion service. The API speaks snake_case; we map to
// camelCase at this boundary so the rest of the SPA stays idiomatic.

// A marked-up-copy pointer attached to a comment (Phase 7.1). `renditionUid` is a
// hidden-child `markup` PDF rendition of the thread's file; `name` is its filename
// (for the download affordance); `page` is where the author was annotating. Opaque
// to the discussion service — the frontend PDF viewer interprets it. Mirrors the way
// a 3D thread anchor points at its snapshot rendition.
export interface CommentMarkup {
  renditionUid: string
  name?: string
  page?: number
}

export interface Comment {
  id: string
  threadId: string
  parentCommentId: string | null
  author: string
  body: string
  createdAt: string
  editedAt: string | null
  deleted: boolean
  redacted: boolean
  redactedBy?: string | null
  redactedReason?: string | null
  fileUid?: string
  // Phase 7.1: an attached browser-annotated copy of the PDF, or null/undefined.
  markup?: CommentMarkup | null
}

export interface Revision {
  body: string
  editedAt: string
}

export interface MentionUser {
  user: string
  email: string
}

// A 3D annotation anchor (§4/§9): the current view captured as a BCF-2.1
// viewpoint, plus an optional world-space marker and source-tagged object refs.
// null anchor = a plain file-level comment (unchanged behaviour). The `viewpoint`
// is what xeokit's BCFViewpointsPlugin.getViewpoint() emits — camera, visibility,
// selection, clipping planes, snapshot — so it restores exactly via setViewpoint().
// A captured measurement endpoint: a world-space point and (when the pick landed on
// geometry) the id of the element it snapped to, so the measurement can be re-pinned.
export interface AnchorMeasurePoint {
  pos: [number, number, number]
  entity?: string
}

// A measurement persisted with a comment (Option B — FileEngine-native, since BCF
// has no measurement/dimension entity). `points` holds the ordered endpoints:
// distance → [origin, target]; angle → [origin, corner, target]. `value` is the
// length/angle at capture time, kept for reference (the viewer recomputes on render).
export interface AnchorMeasurement {
  type: 'distance' | 'angle'
  points: AnchorMeasurePoint[]
  value?: number
}

/**
 * Which 3D model a viewpoint was captured against.
 *
 * A differenced model is just another 3D model: it lives under the same file and
 * shares that file's comments. But a viewpoint recorded on the comparison means
 * nothing over the plain model — the changed elements it frames are not there.
 * So the anchor names which of the two it belongs to, and activating a comment
 * switches the viewer to it. Absent = the file's own model, which is what every
 * anchor recorded before comparisons existed.
 */
export interface AnchorModelSource {
  kind: 'model' | 'diff'
  base?: string
  target?: string
}

export interface ModelViewpointAnchor {
  kind: 'model-viewpoint'
  model_source?: AnchorModelSource
  schema: string
  viewpoint: unknown
  marker?: { x: number; y: number; z: number }
  object_refs?: unknown[]
  snapshot_rendition_uid?: string
  measurements?: AnchorMeasurement[]
}

// A comparison anchor (COMMENTS_ON_DIFFERENCES §2): the *rendering set* a comment
// was made against, named by the same cache key the service computes a diff under
// — (file_uid, base, target, plugin, plugin_version). Naming the key rather than
// the rendition uids is what makes the anchor durable: the children can be evicted
// and recomputed, and this still points at the same comparison, because the
// pipeline is deterministic. `manifest_uid` is the commit marker at capture time,
// carried so a restore can tell "recomputed" from "never existed".
//
// The server stores anchors as opaque JSONB, so this needs no backend change; it
// is the viewer for `kind` that knows how to restore one.
export interface DiffViewAnchor {
  kind: 'diff-view'
  file_uid: string
  base: string
  target: string
  plugin: string
  plugin_version: string
  manifest_uid?: string
  /**
   * Where the author was looking. Page and view alone are not a location on a
   * large drawing, so the viewport comes too: `zoom` is relative to fit-width
   * (1 = the whole page) and the pan is in fitted-page pixels.
   */
  page?: number
  view?: 'before' | 'after' | 'difference'
  zoom?: number
  pan_x?: number
  pan_y?: number
}

/** Every anchor kind a thread can carry. Discriminate on `kind`. */
export type ThreadAnchor = ModelViewpointAnchor | DiffViewAnchor

export interface Thread {
  id: string
  fileUid: string
  version: string
  title: string
  status: 'open' | 'resolved'
  openedBy: string
  createdAt: string
  updatedAt: string
  resolvedBy: string | null
  resolvedVersion: string | null
  anchorStale: boolean
  anchor: ThreadAnchor | null
  comments?: Comment[]
}

export interface Notification {
  id: number
  kind: string
  fileUid: string
  threadId: string | null
  reviewId: string | null
  actor: string
  createdAt: string
  readAt: string | null
  /**
   * Which system raised this — mapped server-side at write time, never derived
   * here by string-matching the kind. Deriving it in the SPA would put the
   * mapping in the one place that does not know when a new kind is added.
   */
  source: string
  /** Share items only: the link, for deep-linking to its Share tab. */
  shareLinkUid: string | null
  /**
   * Share items only: text that lets the row render WITHOUT resolving the
   * resource — which is the point, since "your link stopped working" usually
   * means the user can no longer read it.
   */
  detailText: string | null
  /**
   * Non-share items: the document's name, resolved by discussion as the user when
   * it assembles the feed (a mention named only who). Absent/null when the core
   * would not give it.
   */
  fileName?: string | null
}

export interface Activity {
  id: number
  fileUid: string
  eventType: string
  version: string
  name: string
  path: string
  actor: string
  ts: string
}

export interface FlagCounts {
  mentions: number
  reviews: number
}

export interface ReviewListBounds {
  limit?: number
  finishedWithinDays?: number
}

export interface ReviewRequest {
  id: string
  fileUid: string
  version: string
  threadId: string | null
  requester: string
  reviewer: string
  // 'completed' is the legacy terminal state (older records); explicit review
  // decisions now land as 'approved' / 'rejected'.
  status: 'requested' | 'acknowledged' | 'completed' | 'declined' | 'approved' | 'rejected'
  outcome: string | null
  createdAt: string
  acknowledgedAt: string | null
  completedAt: string | null
}

function toReview(r: Record<string, unknown>): ReviewRequest {
  return {
    id: r.id as string,
    fileUid: r.file_uid as string,
    version: (r.version as string) ?? '',
    threadId: (r.thread_id as string) ?? null,
    requester: r.requester as string,
    reviewer: r.reviewer as string,
    status: (r.status as ReviewRequest['status']) ?? 'requested',
    outcome: (r.outcome as string) ?? null,
    createdAt: r.created_at as string,
    acknowledgedAt: (r.acknowledged_at as string) ?? null,
    completedAt: (r.completed_at as string) ?? null,
  }
}

// The stored JSONB markup shape is snake_case ({rendition_uid,name,page}); map it to
// the camelCase CommentMarkup at this boundary (and back, for writes).
function markupFromWire(m: unknown): CommentMarkup | null {
  if (!m || typeof m !== 'object') return null
  const r = m as Record<string, unknown>
  const renditionUid = (r.rendition_uid as string) ?? (r.renditionUid as string)
  if (!renditionUid) return null
  return { renditionUid, name: (r.name as string) ?? undefined, page: (r.page as number) ?? undefined }
}

export function markupToWire(m: CommentMarkup): Record<string, unknown> {
  return { rendition_uid: m.renditionUid, name: m.name, page: m.page }
}

function toComment(c: Record<string, unknown>): Comment {
  return {
    id: c.id as string,
    threadId: c.thread_id as string,
    parentCommentId: (c.parent_comment_id as string) ?? null,
    author: c.author as string,
    body: (c.body as string) ?? '',
    createdAt: c.created_at as string,
    editedAt: (c.edited_at as string) ?? null,
    deleted: !!c.deleted,
    redacted: !!c.redacted,
    redactedBy: (c.redacted_by as string) ?? null,
    redactedReason: (c.redacted_reason as string) ?? null,
    fileUid: c.file_uid as string | undefined,
    markup: markupFromWire(c.markup),
  }
}

function toThread(t: Record<string, unknown>): Thread {
  return {
    id: t.id as string,
    fileUid: t.file_uid as string,
    version: (t.version as string) ?? '',
    title: (t.title as string) ?? '',
    status: (t.status as 'open' | 'resolved') ?? 'open',
    openedBy: t.opened_by as string,
    createdAt: t.created_at as string,
    updatedAt: t.updated_at as string,
    resolvedBy: (t.resolved_by as string) ?? null,
    resolvedVersion: (t.resolved_version as string) ?? null,
    anchorStale: !!t.anchor_stale,
    anchor: (t.anchor as ThreadAnchor) ?? null,
    comments: Array.isArray(t.comments) ? (t.comments as Record<string, unknown>[]).map(toComment) : undefined,
  }
}

function toNotification(n: Record<string, unknown>): Notification {
  return {
    id: n.id as number,
    kind: n.kind as string,
    fileUid: n.file_uid as string,
    threadId: (n.thread_id as string) ?? null,
    reviewId: (n.review_id as string) ?? null,
    actor: n.actor as string,
    createdAt: n.created_at as string,
    readAt: (n.read_at as string) ?? null,
    // Falls back to 'other' rather than to a guess: an unrecognised source gets
    // its own heading, so a new kind degrades visibly instead of vanishing.
    source: (n.source as string) || 'other',
    shareLinkUid: (n.share_link_uid as string) ?? null,
    detailText: (n.detail_text as string) ?? null,
    fileName: (n.file_name as string | null | undefined) ?? null,
  }
}

function toActivity(a: Record<string, unknown>): Activity {
  return {
    id: a.id as number,
    fileUid: a.file_uid as string,
    eventType: a.event_type as string,
    version: (a.version as string) ?? '',
    name: (a.name as string) ?? '',
    path: (a.path as string) ?? '',
    actor: (a.actor as string) ?? '',
    ts: a.ts as string,
  }
}

// Pull @handles out of a comment body so they can be sent as the mentions array
// (the backend validates each against who-can-read; §5.1).
export function extractMentions(text: string): string[] {
  return [...new Set([...(text || '').matchAll(/@([\w.@-]+)/g)].map((m) => m[1]))]
}

export const discussionService = {
  // -- threads & comments -------------------------------------------------
  async listThreads(fileUid: string, status?: 'open' | 'resolved'): Promise<Thread[]> {
    const { data } = await discussionClient.get(`/files/${fileUid}/threads`, {
      params: status ? { status } : {},
    })
    return (data?.threads ?? []).map(toThread)
  },

  async openThread(
    fileUid: string,
    payload: {
      title?: string
      body: string
      version?: string
      mentions?: string[]
      anchor?: ThreadAnchor | null
      markup?: CommentMarkup | null
    },
  ): Promise<Thread> {
    const { markup, ...rest } = payload
    const { data } = await discussionClient.post(`/files/${fileUid}/threads`, {
      ...rest,
      ...(markup ? { markup: markupToWire(markup) } : {}),
    })
    return toThread(data)
  },

  async getThread(threadId: string): Promise<Thread> {
    const { data } = await discussionClient.get(`/threads/${threadId}`)
    return toThread(data)
  },

  async reply(
    threadId: string,
    body: string,
    opts: { mentions?: string[]; parentCommentId?: string; markup?: CommentMarkup | null } = {},
  ): Promise<Comment> {
    const { data } = await discussionClient.post(`/threads/${threadId}/comments`, {
      body,
      mentions: opts.mentions ?? [],
      parent_comment_id: opts.parentCommentId,
      ...(opts.markup ? { markup: markupToWire(opts.markup) } : {}),
    })
    return toComment(data)
  },

  async revisions(commentId: string): Promise<Revision[]> {
    const { data } = await discussionClient.get(`/comments/${commentId}/revisions`)
    return (data?.revisions ?? []).map((r: Record<string, unknown>) => ({
      body: (r.body as string) ?? '',
      editedAt: r.edited_at as string,
    }))
  },

  async mentionable(fileUid: string, q: string): Promise<MentionUser[]> {
    if (!q) return []
    const { data } = await discussionClient.get(`/files/${fileUid}/mentionable`, { params: { q } })
    return (data?.users ?? []) as MentionUser[]
  },

  async setThreadStatus(threadId: string, status: 'open' | 'resolved', resolvedVersion?: string): Promise<Thread> {
    const { data } = await discussionClient.patch(`/threads/${threadId}`, {
      status,
      resolved_version: resolvedVersion,
    })
    return toThread(data)
  },

  async editComment(commentId: string, body: string): Promise<Comment> {
    const { data } = await discussionClient.patch(`/comments/${commentId}`, { body })
    return toComment(data)
  },

  async deleteComment(commentId: string): Promise<boolean> {
    const { data } = await discussionClient.delete(`/comments/${commentId}`)
    return !!data?.deleted
  },

  async redactComment(commentId: string, reason: string): Promise<Comment> {
    const { data } = await discussionClient.post(`/comments/${commentId}/redact`, { reason })
    return toComment(data)
  },

  async getComment(commentId: string): Promise<Comment> {
    const { data } = await discussionClient.get(`/comments/${commentId}`)
    return toComment(data)
  },

  // -- reviews ------------------------------------------------------------
  async raiseReview(
    fileUid: string,
    reviewers: string[],
    opts: { version?: string; threadId?: string } = {},
  ): Promise<ReviewRequest[]> {
    const { data } = await discussionClient.post(`/files/${fileUid}/reviews`, {
      reviewers,
      version: opts.version,
      thread_id: opts.threadId,
    })
    return (data?.reviews ?? []).map(toReview)
  },

  // Newest first. The server bounds the list (F12): by default 50 rows and
  // finished reviews from the last 14 days; `finishedWithinDays: 0` is open only.
  async listReviews(role: 'requester' | 'reviewer' | 'both' = 'both', status?: string,
                    opts: ReviewListBounds = {}): Promise<ReviewRequest[]> {
    return (await this.listReviewsPage(role, opts, status)).reviews
  },

  /** As listReviews, saying whether the server stopped at the limit. */
  async listReviewsPage(role: 'requester' | 'reviewer' | 'both' = 'both',
                        opts: ReviewListBounds = {}, status?: string):
      Promise<{ reviews: ReviewRequest[]; truncated: boolean }> {
    const params: Record<string, unknown> = { role, status }
    if (opts.limit !== undefined) params.limit = opts.limit
    if (opts.finishedWithinDays !== undefined) params.finished_within_days = opts.finishedWithinDays
    const { data } = await discussionClient.get('/reviews', { params })
    return { reviews: (data?.reviews ?? []).map(toReview), truncated: !!data?.truncated }
  },

  // The full review record for one file — every request raised on it (any
  // requester/reviewer), READ-gated on the anchor. Backs the side-bar Reviews tab.
  async listFileReviews(fileUid: string, status?: string): Promise<ReviewRequest[]> {
    const { data } = await discussionClient.get(`/files/${fileUid}/reviews`, {
      params: status ? { status } : {},
    })
    return (data?.reviews ?? []).map(toReview)
  },

  async acknowledgeReview(reviewId: string): Promise<ReviewRequest> {
    const { data } = await discussionClient.post(`/reviews/${reviewId}/acknowledge`)
    return toReview(data)
  },

  // Terminal review decision. Approve/reject route to the *explicit* endpoints so
  // the discussion service emits review.approved / review.rejected — the recognized
  // types promoted to the shared fileengine:events stream that folder_actions'
  // move-on-decision automations listen for. The legacy /complete endpoint (→
  // review.completed) is NOT promoted, so using it silently breaks those chains.
  // A non-approval outcome ('rejected' or 'changes') is a rejection; the outcome
  // label is preserved on the record.
  async completeReview(reviewId: string, outcome?: string): Promise<ReviewRequest> {
    const path =
      outcome === 'approved'
        ? `/reviews/${reviewId}/approve`
        : `/reviews/${reviewId}/reject`
    const { data } = await discussionClient.post(path, { outcome })
    return toReview(data)
  },

  // -- dashboard ----------------------------------------------------------
  async attention(opts: { limit?: number; unread?: boolean } = {}): Promise<Notification[]> {
    const { data } = await discussionClient.get('/dashboard/attention', { params: opts })
    return (data?.items ?? []).map(toNotification)
  },

  async markSeen(notificationId: number): Promise<boolean> {
    const { data } = await discussionClient.post(`/dashboard/attention/${notificationId}/seen`)
    return !!data?.seen
  },

  async activity(opts: { limit?: number } = {}): Promise<Activity[]> {
    const { data } = await discussionClient.get('/dashboard/activity', { params: opts })
    return (data?.items ?? []).map(toActivity)
  },

  // -- file-list attention flags (batch, §10e) ----------------------------
  async flags(fileUids: string[]): Promise<Record<string, FlagCounts>> {
    if (!fileUids.length) return {}
    const { data } = await discussionClient.post('/attention/flags', { file_uids: fileUids })
    return (data?.flags ?? {}) as Record<string, FlagCounts>
  },
}
