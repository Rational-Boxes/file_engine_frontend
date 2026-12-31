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

import axios, { type AxiosInstance } from 'axios'
import { installOverloadHandling } from '@/services/serverBusy'
import { tokenStorage } from '@/utils/tokenStorage'
import { SERVICE_PATHS, serviceBase } from '@/services/serviceBase'

// Single axios instance pointed at the http_bridge REST proxy. Every request
// carries the opaque bridge bearer token; a 401 means the token is missing or
// expired (bridge tokens have a fixed TTL and cannot be refreshed), so we clear
// it and bounce to the login page.
// Same-origin `/api` by default (Vite proxy in dev, nginx in prod); VITE_API_BASE
// overrides. See serviceBase.ts for why the default is a path, not a localhost URL.
export const API_BASE = serviceBase(import.meta.env.VITE_API_BASE, SERVICE_PATHS.api)

// Root directory is the all-zeros UUID (the bridge is UID-native).
export const ROOT_UID = '00000000-0000-0000-0000-000000000000'

const apiClient: AxiosInstance = axios.create({
  baseURL: API_BASE,
})

apiClient.interceptors.request.use((config) => {
  const token = tokenStorage.getAccessToken()
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  // Scope every request to the user's selected tenant (the bridge honors
  // X-Tenant per request, overriding the token's issue-time tenant).
  const tenant = tokenStorage.getActiveTenant()
  if (tenant) {
    config.headers['X-Tenant'] = tenant
  }
  return config
})

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status
    // 401: token missing/expired. 403 + 2fa_required: the active tenant requires a
    // second factor this (password-only) session hasn't cleared — e.g. after
    // switching into a tenant that mandates 2FA. Both require a fresh login; the
    // 2FA case adds ?reason=2fa so the login page can explain, and re-login will
    // run the challenge for the persisted active tenant.
    const needs2fa = status === 403 && error.response?.data?.error === '2fa_required'
    if (status === 401 || needs2fa) {
      tokenStorage.clearTokens()
      // /s/ is the outside-recipient landing page. Whoever is there has no
      // account, so sending them to /login strands them — and it would discard
      // a verified recipient session mid-transfer. Their own calls never come
      // through this client (sharePublicService has no interceptor at all), so
      // a 401 reaching here belongs to some other, incidental request.
      const onShareLanding = typeof window !== 'undefined'
        && window.location.pathname.startsWith('/s/')
      if (typeof window !== 'undefined' && window.location.pathname !== '/login'
          && !onShareLanding) {
        window.location.assign(needs2fa ? '/login?reason=2fa' : '/login')
      }
    }
    return Promise.reject(error)
  },
)

// Pull a human-readable message out of an axios error ({"error": "..."} bodies
// from the bridge, else the transport message).
// The reason a service gave, from either error shape the backends use: the
// bridge's {"error": "..."} or FastAPI's {"detail": ...}, where detail is a
// string, an object carrying error / message / reason, or (422) a list of
// validation errors. Without the detail branch every ldap_manager, csai,
// discussion or share refusal surfaced as axios's "Request failed with status
// code 400" and the user never saw why.
export function errorMessage(error: unknown, fallback = 'Request failed'): string {
  if (axios.isAxiosError(error)) {
    return reasonFrom(error.response?.data) || error.message || fallback
  }
  return error instanceof Error ? error.message : fallback
}

function reasonFrom(data: unknown): string {
  if (!data || typeof data !== 'object') return ''
  const d = data as { error?: unknown; detail?: unknown }
  if (typeof d.error === 'string' && d.error) return d.error
  const detail = d.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const first = detail[0] as { msg?: unknown } | undefined
    return typeof first?.msg === 'string' ? first.msg : ''
  }
  if (detail && typeof detail === 'object') {
    const o = detail as { error?: unknown; message?: unknown; reason?: unknown }
    for (const v of [o.message, o.reason, o.error]) if (typeof v === 'string' && v) return v
  }
  return ''
}

// HTTP status of an axios error, if any (undefined for transport/non-axios).
export function errorStatus(error: unknown): number | undefined {
  return axios.isAxiosError(error) ? error.response?.status : undefined
}

export default apiClient

// A 503 means the service is shedding load, not that it is broken: show the busy
// toast and retry safe requests. Shared with every other client so the behaviour
// is the same whichever service is out of capacity.
installOverloadHandling(apiClient)
