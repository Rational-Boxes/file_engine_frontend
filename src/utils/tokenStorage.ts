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

// utils/tokenStorage.ts
import { userKey } from '@/utils/lastTenant'

interface TokenData {
  accessToken: string
  refreshToken: string
  expiresAt: number
}

class SecureTokenStorage {
  private storageKey = 'fileengine_auth'
  private tenantKey = 'fileengine_tenant'
  private tenantsKey = 'fileengine_tenants'
  private currentTokens: TokenData | null = null

  // Store tokens securely
  storeTokens(tokens: TokenData) {
    const tokenData: TokenData = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt
    }
    
    // Store in both localStorage and memory for redundancy
    localStorage.setItem(this.storageKey, JSON.stringify(tokenData))
    
    // Also store in memory for faster access
    this.currentTokens = tokenData
  }

  // Get stored tokens
  getTokens(): TokenData | null {
    if (this.currentTokens) {
      return this.currentTokens
    }
    
    const stored = localStorage.getItem(this.storageKey)
    if (stored) {
      // A corrupt value reads as signed out and is dropped, rather than
      // throwing out of every caller (the auth store's state() among them).
      let parsed: unknown
      try {
        parsed = JSON.parse(stored)
      } catch {
        parsed = null
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        this.currentTokens = parsed as TokenData
        return this.currentTokens
      }
      this.clearTokens()
    }
    
    return null
  }

  // Clear stored tokens
  clearTokens() {
    localStorage.removeItem(this.storageKey)
    localStorage.removeItem(this.tenantKey)
    localStorage.removeItem(this.tenantsKey)
    sessionStorage.removeItem('oauth_code_verifier')
    sessionStorage.removeItem('oauth_state')
    this.currentTokens = null
  }

  // The set of tenants the user can operate in, remembered across reloads so the
  // tenant switcher survives a transient GET /v1/tenants failure (the bridge
  // answers with only the active tenant when LDAP is unreachable).
  //
  // The list is OWNED: it is stored with a hash of the user it was fetched for
  // and is only ever returned for that same user. It used to be a bare array,
  // and the store merged it into whoever signed in next on this origin — so one
  // person's tenants (names of other organisations) appeared in the next
  // person's switcher. A list with no owner, or another user's, reads as empty;
  // that also discards every bare array written by older builds.
  getTenants(user: string | null | undefined): string[] {
    if (!user) return []
    try {
      const raw = localStorage.getItem(this.tenantsKey)
      const parsed = raw ? JSON.parse(raw) : null
      if (!parsed || Array.isArray(parsed) || parsed.u !== userKey(user)) return []
      return Array.isArray(parsed.t) ? parsed.t.filter((t: unknown): t is string => typeof t === 'string') : []
    } catch {
      return []
    }
  }

  setTenants(tenants: string[], user?: string | null) {
    if (tenants.length && user) {
      localStorage.setItem(this.tenantsKey, JSON.stringify({ u: userKey(user), t: tenants }))
    } else {
      localStorage.removeItem(this.tenantsKey)
    }
  }

  // Active tenant: the tenant the user has selected for subsequent requests.
  // Sent as the X-Tenant header by the API client; persisted so a reload keeps
  // the chosen tenant. Cleared together with the token on logout.
  getActiveTenant(): string | null {
    return localStorage.getItem(this.tenantKey)
  }

  setActiveTenant(tenant: string | null) {
    if (tenant) localStorage.setItem(this.tenantKey, tenant)
    else localStorage.removeItem(this.tenantKey)
  }

  // Get access token
  getAccessToken(): string | null {
    const tokens = this.getTokens()
    if (!tokens) return null
    
    // Check if token is expired
    if (Date.now() >= tokens.expiresAt) {
      return null
    }
    
    return tokens.accessToken
  }

  // Get refresh token
  getRefreshToken(): string | null {
    const tokens = this.getTokens()
    return tokens ? tokens.refreshToken : null
  }

  // Check if user is authenticated
  isAuthenticated(): boolean {
    return !!this.getAccessToken()
  }
}

export const tokenStorage = new SecureTokenStorage()