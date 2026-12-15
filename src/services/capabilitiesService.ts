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

// What this deployment offers.
//
// Features here are a-la-carte: a deployment may run without in-browser editing,
// without a chat provider, without web search, without an embedding model. The
// SPA used to offer all of them and let whichever service was absent produce the
// error — an "Edit in browser" button that answered 404 where no Document Server
// exists, and no way for the user to tell a missing feature from a broken one.
//
// SHAPE, because it is meant to grow. Sections are namespaced by feature and
// merged, so bringing another optional service into the picture — discussion,
// sharing, BCF, difference — is a matter of adding its probe below and reading a
// new section, not of reworking the callers. Each service answers for itself
// (nothing else knows its configuration), so this merges several small documents
// rather than fetching one big one from a service that would have to guess.
//
// UNKNOWN IS NOT OFF. A deployment running an older service has no capabilities
// endpoint and answers 404. That is reported as AVAILABLE, deliberately: "I could
// not ask" is not "it is switched off", and treating it as off would silently
// withdraw working features from every deployment that has not been upgraded
// yet. Per-object permission checks still apply, so the worst case is the
// behaviour we had before any of this existed.

import axios from 'axios'
import csaiClient from '@/services/csaiClient'
import { SERVICE_PATHS, serviceBase } from '@/services/serviceBase'
import { tokenStorage } from '@/utils/tokenStorage'

export interface EditingCapability {
  available: boolean
  /** Which condition failed. For an operator reading a support question, not
   *  for display. */
  reason: string
  /** Extensions the Document Server will open, per the deployment itself, so
   *  the SPA need not keep its own copy in step. */
  extensions: string[]
}

/** One plugin's slice of csai's convertible formats (capabilities.conversion). */
export interface ConversionFormat {
  plugin: string
  /** Renders AND the tools it needs are installed here. */
  preview: boolean
  /** Extracts searchable text. */
  text: boolean
  /** Lower-case, no dot; `city.json` appears whole. */
  extensions: string[]
}

export interface ConversionCapability {
  /** csai reported its formats. False for a csai too old to say — read as
   *  unknown, never as "nothing converts". */
  known: boolean
  formats: ConversionFormat[]
}

export interface FeatureCapability {
  available: boolean
  [k: string]: unknown
}

export interface DeploymentCapabilities {
  // Reported by csai, which knows its own configuration in detail.
  editing: EditingCapability
  chat: FeatureCapability
  webSearch: FeatureCapability
  search: FeatureCapability
  /** Media publishing (MEDIA_SHARE.md §4.6): FFmpeg, an encoder, a running
   *  media worker. Absent => the UI offers no media share and no pointer. */
  media: FeatureCapability
  /** Which formats the installed conversion plugins can render. */
  conversion: ConversionCapability
  // Optional services, each detected by asking it something cheap.
  discussion: FeatureCapability
  sharing: FeatureCapability
  difference: FeatureCapability
  /** 3D model comparison — an AEC (Project plan) feature in the hosted service.
   *  Read from difference_service's /whoami `plan.aec`; PDF comparison is in
   *  every plan and follows `difference` alone. */
  model3dDiff: FeatureCapability
  folderActions: FeatureCapability
  bcf: FeatureCapability
  audit: FeatureCapability
}

// What we assume when a service cannot be asked. Everything on, so an
// un-upgraded or briefly unreachable deployment behaves exactly as it did
// before any of this existed.
const ASSUME_AVAILABLE: DeploymentCapabilities = {
  editing: { available: true, reason: '', extensions: [] },
  chat: { available: true },
  webSearch: { available: true },
  search: { available: true },
  // NOT assumed: a media share on a deployment that cannot encode would mint a
  // link that never plays. Off until csai says otherwise.
  media: { available: false },
  // Unknown, not empty: conversion stays offered until csai says otherwise.
  conversion: { known: false, formats: [] },
  discussion: { available: true },
  sharing: { available: true },
  difference: { available: true },
  model3dDiff: { available: true },
  folderActions: { available: true },
  bcf: { available: true },
  audit: { available: true },
}

// One cheap, authenticated, already-existing endpoint per optional service.
// Chosen for being small and for existing in every release — a probe path that
// only newer builds serve would report older ones as absent.
const PROBES: Record<string, { base: string; path: string }> = {
  discussion: { base: SERVICE_PATHS.discuss, path: '/whoami' },
  sharing: { base: SERVICE_PATHS.share, path: '/v1/links' },
  difference: { base: SERVICE_PATHS.difference, path: '/whoami' },
  folderActions: { base: SERVICE_PATHS.folderActions, path: '/action-types' },
  bcf: { base: SERVICE_PATHS.bcf, path: '/2.1/projects' },
  audit: { base: SERVICE_PATHS.audit, path: '/v1/security/rules' },
}

const PROBE_TIMEOUT_MS = 4000

// Is a service actually there?
//
// A 200 IS NOT ENOUGH, and this is the trap the whole probe exists to avoid.
// When a deployment has no location for a service, the request falls through to
// the SPA's own `location /` and comes back as index.html with HTTP 200 — the
// documented failure that once made a missing audit service look like a
// front-end type error rather than an absent service. So the body has to be
// JSON as well.
//
// 401/403 mean the service answered and declined, which is proof it is running.
// 404 and 5xx mean it is not there, or the edge cannot reach it.
//
// A TRANSPORT failure is treated as available, not absent: a timeout or a
// dropped connection is "I could not ask", and stripping features off the UI
// because one probe blipped would be worse than leaving them and letting the
// real call report the problem.
/** The error code a service sends when the feature is outside the tenant's plan
 *  (bcf_services / difference_service plan_features.NOT_IN_PLAN). */
export const NOT_IN_PLAN = 'feature_not_in_plan'

/** True when an error body says "not in this workspace's plan". FastAPI nests it
 *  under `detail`; accepted at the top level too. */
export function isNotInPlan(data: unknown): boolean {
  const d = data as { error?: unknown; detail?: { error?: unknown } } | null | undefined
  return d?.error === NOT_IN_PLAN || d?.detail?.error === NOT_IN_PLAN
}

interface ProbeResult {
  available: boolean
  /** The JSON body of a 2xx answer, for probes that read more than presence. */
  data?: unknown
}

async function probe(base: string, path: string): Promise<boolean> {
  return (await probeFull(base, path)).available
}

async function probeFull(base: string, path: string): Promise<ProbeResult> {
  // Same headers the real clients send — a probe that arrived unauthenticated
  // would be answered 401 by every service and prove nothing about any of them.
  const token = tokenStorage.getAccessToken()
  const tenant = tokenStorage.getActiveTenant()
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (tenant) headers['X-Tenant'] = tenant
  try {
    const res = await axios.get(serviceBase(undefined, base) + path, {
      timeout: PROBE_TIMEOUT_MS,
      headers,
      // We inspect the status ourselves; 4xx is information, not an exception.
      validateStatus: () => true,
    })
    // A refusal BECAUSE OF THE PLAN is the one 403 that means "not for you":
    // the service is there, but this workspace is not on the plan that includes
    // it (the AEC fence on BCF), so the UI hides it like an absent service.
    if (res.status === 403 && isNotInPlan(res.data)) return { available: false }
    if (res.status === 401 || res.status === 403) return { available: true }
    if (res.status < 200 || res.status >= 300) return { available: false }
    const json = String(res.headers?.['content-type'] ?? '').includes('json')
    return json ? { available: true, data: res.data } : { available: false }
  } catch {
    return { available: true } // unknown is not off
  }
}

let cached: Promise<DeploymentCapabilities> | null = null

// Whether csai's own answer is MISSING (401, timeout, network) rather than a
// "no". Production 2026-10-04: a page opened with an expired token got 401 here,
// signed in without reloading, and kept that failure for the session — every
// optimistic flag hid it, but media starts OFF, so the media share never
// appeared. Unknown is re-asked (recheckCsai); a real "no" from csai is not.
let csaiUnknown = false

async function fetchCsaiCapabilities(): Promise<Partial<DeploymentCapabilities>> {
  const { data } = await csaiClient.get('/v1/capabilities')
  const ed = data?.editing ?? {}
  return {
    editing: {
      available: ed.available !== false,
      reason: String(ed.reason ?? ''),
      extensions: Array.isArray(ed.extensions) ? ed.extensions : [],
    },
    chat: { ...(data?.chat ?? {}), available: data?.chat?.available !== false },
    webSearch: { ...(data?.web_search ?? {}), available: data?.web_search?.available !== false },
    search: { ...(data?.search ?? {}), available: data?.search?.available !== false },
    // csai names it `publish` (can this deployment encode, with a worker
    // running?) — `available` is accepted too so a renamed field cannot
    // silently hide the feature again; the E2E asserts the live shape.
    media: { ...(data?.media ?? {}),
             available: data?.media?.publish === true || data?.media?.available === true },
    conversion: parseConversion(data?.conversion),
  }
}

function parseConversion(raw: unknown): ConversionCapability {
  const formats = (raw as { formats?: unknown })?.formats
  if (!Array.isArray(formats)) return { known: false, formats: [] }
  return {
    known: true,
    formats: formats
      .filter((f) => f && Array.isArray(f.extensions))
      .map((f) => ({
        plugin: String(f.plugin ?? ''),
        preview: f.preview === true,
        text: f.text === true,
        extensions: (f.extensions as unknown[]).map((e) => String(e).toLowerCase()),
      })),
  }
}

async function detect(): Promise<DeploymentCapabilities> {
  const names = Object.keys(PROBES)
  // Everything at once and nothing allowed to fail the set: one absent service
  // must not stop the others being detected.
  const [csai, ...probes] = await Promise.all([
    fetchCsaiCapabilities().then((c) => { csaiUnknown = false; return c })
      .catch(() => { csaiUnknown = true; return {} as Partial<DeploymentCapabilities> }),
    ...names.map((n) => probeFull(PROBES[n].base, PROBES[n].path)),
  ])
  const detected: Record<string, FeatureCapability> = {}
  names.forEach((n, i) => {
    detected[n] = { available: (probes[i] as ProbeResult).available }
  })
  // 3D comparison: difference_service's /whoami reports the tenant's plan. Only an
  // explicit `false` turns it off — an older service that does not say, or a plan
  // it could not read (null), keeps it offered.
  const whoami = (probes[names.indexOf('difference')] as ProbeResult | undefined)?.data as
    { plan?: { aec?: unknown } } | undefined
  detected.model3dDiff = { available: whoami?.plan?.aec !== false }
  return { ...ASSUME_AVAILABLE, ...detected, ...csai } as DeploymentCapabilities
}

// Re-ask the given probed services. Only names in PROBES are asked: csai's
// sections describe its configuration, and a "no" there is not a blip.
//
// Recoveries are folded into the shared answer, so anything that calls load()
// later sees the service as present. A service still absent is left as it was —
// and nothing here ever turns a present service off: a verdict of "available" is
// kept for the session exactly as before.
async function recheck(names: string[]): Promise<Record<string, boolean>> {
  const known = names.filter((n) => n in PROBES)
  if (!known.length) return {}
  const results = await Promise.all(known.map((n) => probe(PROBES[n].base, PROBES[n].path)))
  const out: Record<string, boolean> = {}
  known.forEach((n, i) => {
    out[n] = results[i]
  })
  const recovered = known.filter((n) => out[n])
  if (recovered.length && cached) {
    const prev = await cached.catch(() => ASSUME_AVAILABLE)
    const next = { ...prev } as unknown as Record<string, FeatureCapability>
    for (const n of recovered) next[n] = { ...(next[n] ?? {}), available: true }
    cached = Promise.resolve(next as unknown as DeploymentCapabilities)
  }
  return out
}

/** Ask csai again after its answer was missing. Folded into the shared answer on
 *  success, so later load() callers see it; null while it is still unanswered. */
async function recheckCsai(): Promise<Partial<DeploymentCapabilities> | null> {
  let got: Partial<DeploymentCapabilities>
  try {
    got = await fetchCsaiCapabilities()
  } catch {
    return null
  }
  csaiUnknown = false
  if (cached) {
    const prev = await cached.catch(() => ASSUME_AVAILABLE)
    cached = Promise.resolve({ ...prev, ...got } as DeploymentCapabilities)
  }
  return got
}

export const capabilitiesService = {
  /** True while csai's own capability answer has not been received. */
  csaiUnknown(): boolean {
    return csaiUnknown
  },
  recheckCsai,
  /** The services detected by probing — the only ones a re-check revisits. */
  recheckable(): string[] {
    return Object.keys(PROBES)
  },
  recheck,
  // Asked once per session and shared: this describes the deployment, so
  // re-asking per view would be a request each time to learn something that
  // rarely changes. The exception is a service found ABSENT, which may have been
  // a blip — useCapabilities re-asks those on a backing-off timer (recheck). The promise itself is the cache, so callers racing at
  // startup share one round rather than issuing several.
  load(): Promise<DeploymentCapabilities> {
    if (!cached) cached = detect().catch(() => ASSUME_AVAILABLE)
    return cached
  },

  /** Test seam, and the hook for a re-probe if a deployment changes under a
   *  live session. */
  reset() {
    cached = null
    csaiUnknown = false
  },
}
