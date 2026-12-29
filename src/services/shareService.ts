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

import shareClient from '@/services/shareClient'

/** 0 = download a file, 1 = drop box, 2 = download a folder as a zip,
 *  3 = let someone watch a video or listen to audio (MEDIA_SHARE.md §6.1). */
export const ShareKind = { FILE: 0, UPLOAD: 1, FOLDER: 2, MEDIA: 3 } as const
export type ShareKindValue = (typeof ShareKind)[keyof typeof ShareKind]

/**
 * The computed state of a link, as one badge.
 *
 * `not_working` is the one that earns its place: a link can stop working with
 * nothing about the link having changed — someone edited an ACL three folders
 * up, or the pinned version was culled. Without it the creator's experience is
 * "my recipient says it's broken and everything looks fine to me".
 */
export type ShareStatus =
  | 'active' | 'expired' | 'revoked' | 'exhausted' | 'blocked' | 'not_working'

/**
 * The states a link can never come back from. Mirrors `Link.is_dead` in the
 * service — the server refuses to widen these with a 409, and the UI should not
 * offer the control in the first place.
 *
 * `blocked` is absent on purpose: a lockout lifts, so adding an address to a
 * locked link is a real grant that simply waits. So is `not_working`, which is
 * about the CREATOR's access to the resource, not about the link.
 */
const DEAD_STATUSES: readonly ShareStatus[] = ['revoked', 'expired', 'exhausted']

/** May this link's recipient list still be widened? Unknown status => yes, so
 *  a caller that has not loaded the badge yet is not silently locked out. */
export function canWidenLink(status?: ShareStatus): boolean {
  return !status || !DEAD_STATUSES.includes(status)
}

/**
 * Who may watch a media link (MEDIA_SHARE.md §5). The difference between these
 * IS the security posture of the link, so the UI shows all three, never a
 * collapsed dropdown. Fixed at creation — the database refuses a change.
 */
export type AccessMode = 'verified' | 'claimed' | 'open'
export type MediaState = 'pending_media' | 'ready' | 'failed'

/** A link shown under a media link's player ("for more information…"). */
export interface FollowLink {
  url: string
  title: string
}

export interface ShareLink {
  link_uid: string
  kind: ShareKindValue
  resource_uid: string
  created_by: string
  created_at: string
  /** null = the link never expires ("No expiry" at creation). */
  expires_at: string | null
  revoked_at: string | null
  revoked_by: string | null
  status: ShareStatus
  max_uses: number
  uses_consumed: number
  max_uses_per_recipient: number
  max_bytes: number
  bytes_consumed: number
  max_file_bytes: number
  max_files: number
  files_consumed: number
  pinned_version: string | null
  follow_folder: boolean
  include_subdirs: boolean
  archive_bytes: number | null
  note: string | null
  access_mode?: AccessMode
  // Media links only (kind 3).
  max_viewers?: number
  allowed_embed_origins?: string[] | null
  display_name?: string | null
  /** The sign-off link shown under the player (opens in a new tab). */
  follow_link_url?: string | null
  follow_link_title?: string | null
  /** Every sign-off link, in order (the pair above is the first of them). */
  follow_links?: FollowLink[]
  media_state?: MediaState | null
  /** The source version the link currently plays (the newest PUBLISHED one). */
  media_version?: string | null
  duration_ms?: number | null
  output_bytes?: number | null
  poster_uid?: string | null
  /** Only ever present on the creation response — see `CreatedShareLink`. */
  not_working_reason?: string
  not_working_message?: string
}

/**
 * A link together with its secret-bearing URL: the creation response, or a
 * later reveal/reissue of it.
 *
 * Where the deployment seals secrets (`revealable`), the creator can come back
 * for it with `reveal`. Otherwise (`secret_shown_once`) this is the only time
 * the URL exists and the UI has to say so unmistakably.
 */
export interface CreatedShareLink extends ShareLink {
  url: string
  secret_shown_once: boolean
  /** The creator can show this link again later. Absent on an older service. */
  revealable?: boolean
  /** Set on a reissue: the previous address no longer works. */
  reissued?: boolean
  member_count?: number
  worst_case_egress_bytes?: number | null
  skipped?: string[]
  /** Media links: the door on the media origin, for embeds (absent when no
   *  media origin is configured). Carries the secret, like `url`. */
  media_url?: string
}

/** One address on the link's allowlist, with how far it has got. */
export interface ShareRecipient {
  email: string
  invited_at: string
  invited_by: string
  last_code_sent_at: string | null
  first_verified_at: string | null
  last_used_at: string | null
  uses_consumed: number
  failed_codes: number
  removed_at: string | null
  removed_by: string | null
  status: 'on_the_list' | 'opened' | 'verified' | 'used' | 'removed'
}

/** One use of a link: who, when, from where, how much. */
export interface ShareRedemption {
  redemption_uid: string
  opened_at: string
  completed_at: string | null
  verified_email: string
  source_addr: string | null
  user_agent: string | null
  bytes_moved: number
  files_moved: number
  /** For a drop, the file the drop created — "what did they send us", one click. */
  result_uid: string | null
  archive_bytes: number | null
  members_served: number
}

export interface CreateShareLinkRequest {
  kind: ShareKindValue
  recipients: string[]
  ttl_days?: number
  expires_at?: string
  /** A perpetual link; only when `capabilities().expiry.no_expiry` is true. */
  no_expiry?: boolean
  max_uses?: number
  max_uses_per_recipient?: number
  max_bytes?: number
  max_file_bytes?: number
  max_files?: number
  follow_latest?: boolean
  follow_folder?: boolean
  include_subdirs?: boolean
  landing_prefix?: string
  ext_allowlist?: string[]
  note?: string
  // Media links (kind 3).
  access_mode?: AccessMode
  /** The creator typed/ticked that anyone with the URL can watch. Open only. */
  confirm_public?: boolean
  /** Ask for the transcode when nothing is published yet (the default). */
  publish?: boolean
  max_viewers?: number
  allowed_embed_origins?: string[]
  /** The public title. Required for an open link: the file name would publish
   *  whatever the internal naming convention says. */
  display_name?: string
  /** Optional: an http(s) link shown with the video ("for more information…").
   *  The title defaults to the link's host on the server. */
  follow_link_url?: string
  follow_link_title?: string
  /** Several such links, shown in this order (at most 5). Send this or the
   *  single pair above, not both. */
  follow_links?: { url: string; title?: string }[]
}

/** What this deployment's share links can do (share_service /capabilities). */
export interface ShareCapabilities {
  enabled: boolean
  /** Absent on a share_service older than "No expiry", which would ignore
   *  `no_expiry` and mint a default-TTL link — so treat absent as off. */
  expiry?: {
    no_expiry: boolean
    max_ttl_days: number
    default_ttl_days: number
  }
  /** Absent on a share_service that cannot reopen links. `reveal`: links
   *  minted now can be shown again; `reissue`: any live link can get a new
   *  address (the only way back for links minted before sealing). */
  links?: {
    reveal: boolean
    reissue: boolean
  }
  media: {
    available: boolean
    open_mode: boolean
    playback_tracking: boolean
    max_bytes: number
    default_max_bytes: number
  }
}

/** One viewer of a media link (MEDIA_SHARE.md §7). */
export interface AudienceRow {
  /** Empty for an open link. For `claimed` it was TYPED, never checked. */
  email: string
  verified: boolean
  on_allowlist: boolean
  first_seen_utc: string
  last_seen_utc: string
  sessions: number
  plays: number
  bytes_served: number
  /** Distinct content played — the headline. */
  coverage_pct: number
  /** Furthest point reached — secondary: scrubbing to the end is 100% here. */
  furthest_pct: number
  completed: boolean
  completed_utc: string
  completion_basis: '' | 'beacon+bytes' | 'beacon' | 'bytes-floor'
  dropoff_seconds: number | null
  device_class: '' | 'desktop' | 'mobile' | 'tablet'
  referer_host: string
  link_uid: string
  mode: AccessMode
  /** '0'/'1' per bucket — what a coverage bar draws. */
  coverage_bits: string
  /** False = no beacon ever arrived. NOT the same as watching 0%. */
  has_playback: boolean
}

export interface LinkAudience {
  link_uid: string
  mode: AccessMode
  tracking: boolean
  unverified_note: string | null
  audience: AudienceRow[]
  totals: {
    viewers: number
    completed: number
    bytes_served: number
    referers: string[]
    /** % of viewers still watching at each bucket (open links). */
    retention: number[]
  }
}

/**
 * A row in the tenant-wide console. Extends `ShareLink` with the three things
 * only an oversight view needs: whose link it is, how many outside addresses
 * can use it, and where the resource sat when it was shared.
 */
export interface AdminShareLink extends ShareLink {
  creator: string
  recipient_count: number
  last_activity: string | null
  /** Captured at share time — stale if the resource has since moved. */
  resource_path: string | null
  resource_depth: number | null
}

export interface DropProvenance {
  /** The VERIFIED address — the trustworthy half. */
  email: string
  at: string
  /** Whose link let them in. */
  shared_by: string
  /** The name it ARRIVED as — differs when a collision renamed it on the way
   *  in, or when someone has renamed it since. */
  stored_name: string | null
}

/** Who has watched a media link — the Dashboard's line for a video share. */
export interface MediaAudienceSummary {
  viewers: number
  watched: number
  completed: number
  last_seen_at: string | null
}

export interface InboxShareLink extends ShareLink {
  recipient_count: number
  /** Media links only (kind 3). */
  audience?: MediaAudienceSummary
}

export interface SharingInbox {
  needsAttention: InboxShareLink[]
  dropBoxes: InboxShareLink[]
  active: InboxShareLink[]
}

export interface AdminShareFilters {
  live?: boolean
  creator?: string
  recipient?: string
  subtree?: string
  status?: string
}

export const shareService = {
  /**
   * Mint a link. The response carries the only copy of the URL.
   *
   * Note there is no `send_invite`: v1 mails no invite. An address entered here
   * *authorizes* someone — it does not contact them — and the form has to say
   * so, because it is the one thing about this feature a user can get wrong
   * without noticing.
   */
  async create(resourceUid: string, body: CreateShareLinkRequest): Promise<CreatedShareLink> {
    const { data } = await shareClient.post(`/v1/nodes/${resourceUid}/links`, body)
    return data
  },

  /** Links this user has minted on one node. */
  async listForNode(resourceUid: string): Promise<ShareLink[]> {
    const { data } = await shareClient.get(`/v1/nodes/${resourceUid}/links`)
    return data.links ?? []
  },

  /** Every link this user has minted; `live` excludes revoked and expired. */
  async listMine(live = true): Promise<ShareLink[]> {
    const { data } = await shareClient.get('/v1/links', { params: { live } })
    return data.links ?? []
  },

  /**
   * One link's live status — this re-runs the authority pre-flight server-side,
   * so it is what surfaces `not_working`. Cheap enough to call when the tab
   * opens; not something to poll.
   */
  async get(linkUid: string): Promise<ShareLink> {
    const { data } = await shareClient.get(`/v1/links/${linkUid}`)
    return data
  },

  /** Revoke. Idempotent — revoking an already-revoked link is a success. */
  /** The link's URL (and media address) again — creator only, audited.
   *  Rejects 409 `not_recoverable` for a link minted before sealing; the
   *  answer to that is `reissue`. */
  async reveal(linkUid: string): Promise<CreatedShareLink> {
    const { data } = await shareClient.post(`/v1/links/${linkUid}/reveal`)
    return data
  },

  /** A new address for a live link; the old one stops working at once. */
  async reissue(linkUid: string): Promise<CreatedShareLink> {
    const { data } = await shareClient.post(`/v1/links/${linkUid}/reissue`)
    return data
  },

  async revoke(linkUid: string): Promise<void> {
    await shareClient.delete(`/v1/links/${linkUid}`)
  },

  async recipients(linkUid: string, includeRemoved = false): Promise<ShareRecipient[]> {
    const { data } = await shareClient.get(`/v1/links/${linkUid}/recipients`, {
      params: { include_removed: includeRemoved },
    })
    return data.recipients ?? []
  },

  /**
   * The usage ledger. Served from share_service's own rows, so an ordinary
   * creator needs no AUDIT_READ scope to see who used their own link.
   */
  async redemptions(linkUid: string, limit = 200): Promise<ShareRedemption[]> {
    const { data } = await shareClient.get(`/v1/links/${linkUid}/redemptions`, {
      params: { limit },
    })
    return data.redemptions ?? []
  },

  async addRecipient(linkUid: string, email: string): Promise<void> {
    await shareClient.post(`/v1/links/${linkUid}/recipients`, { email })
  },

  /**
   * Partial revoke: that address loses access, the link keeps working for
   * everyone else. Cheaper than revoking and re-issuing, which would invalidate
   * the URL for people who already have it.
   */
  async removeRecipient(linkUid: string, email: string): Promise<void> {
    await shareClient.delete(`/v1/links/${linkUid}/recipients/${encodeURIComponent(email)}`)
  },

  /**
   * Which of these files arrived from outside, and from whom — one query for a
   * whole file-list page.
   *
   * Read from the redemption ledger, which mirrors the audit chain. NOT from
   * the file's `share.*` core metadata: the core reserves no namespace there,
   * so anyone with WRITE can rewrite those keys, which disqualifies them as
   * evidence. Keyed on the file uid, so the marker survives a move or rename.
   */
  async provenance(fileUids: string[]): Promise<Record<string, DropProvenance>> {
    if (!fileUids.length) return {}
    const { data } = await shareClient.post('/v1/files/provenance',
                                            { file_uids: fileUids })
    return data.provenance ?? {}
  },

  /**
   * The Dashboard's Sharing panel: "what have I got open right now".
   *
   * Grouped server-side, because the grouping depends on a live pre-flight the
   * SPA cannot run — this is also the call that detects a link having stopped
   * working, which has no triggering event to listen for.
   */
  async inbox(): Promise<SharingInbox> {
    const { data } = await shareClient.get('/v1/links/mine/inbox')
    return {
      needsAttention: data.needs_attention ?? [],
      dropBoxes: data.drop_boxes ?? [],
      active: data.active ?? [],
    }
  },

  /**
   * The tenant-wide view (`tenant_admin` only). 403 for anyone else — the
   * service refuses rather than returning an empty list, because "nothing is
   * shared here" is the most misleading possible answer to this question.
   *
   * Rows arrive ordered by risk (shallowest resource, then recipient count,
   * then remaining budget); the server owns that ordering so the console and
   * any other consumer cannot disagree about what counts as risky.
   */
  async listTenant(filters: AdminShareFilters = {}):
      Promise<{ links: AdminShareLink[]; truncated: boolean; creatorLiveTotal?: number }> {
    const { data } = await shareClient.get('/v1/links', {
      params: { all: true, live: filters.live ?? true, ...filters },
    })
    // `truncated` is returned rather than inferred from a row count: the caller
    // does not know the server's cap, and an oversight view that quietly stops
    // short is worse than one that shows less and says so.
    // `creator_live_total` (with a creator filter only) is what revoke-all will
    // end: every live link of that creator, whatever else is filtered (F7).
    return {
      links: data.links ?? [], truncated: !!data.truncated,
      creatorLiveTotal: typeof data.creator_live_total === 'number' ? data.creator_live_total : undefined,
    }
  },

  /**
   * End every live link one person left open — the departed-employee action.
   * Returns how many were actually revoked, which is the number worth showing:
   * a second run legitimately reports 0.
   */
  async capabilities(): Promise<ShareCapabilities> {
    const { data } = await shareClient.get('/v1/capabilities')
    return data
  },

  /** Who watched this media link, and how much (the creator's own links only). */
  async audience(linkUid: string): Promise<LinkAudience> {
    const { data } = await shareClient.get(`/v1/links/${linkUid}/audience`)
    return data
  },

  /** The same data as the audience sidecar, as a download. */
  async audienceCsv(linkUid: string): Promise<Blob> {
    const { data } = await shareClient.get(`/v1/links/${linkUid}/audience.csv`,
                                           { responseType: 'blob' })
    return data
  },

  /** Regenerate the sidecar now rather than at the next debounce. */
  async flushAudience(linkUid: string): Promise<void> {
    await shareClient.post(`/v1/links/${linkUid}/audience/flush`)
  },

  async revokeAllFor(creator: string): Promise<number> {
    const { data } = await shareClient.post('/v1/admin/revoke-all', { creator })
    return data.revoked ?? 0
  },
}

export default shareService
