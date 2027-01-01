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

import { useRouter } from 'vue-router'
import { activeTenantFromHost, isLoginOrigin, loginUrl } from '@/utils/tenantHost'
import { useAuthStore } from '@/stores/auth'

/**
 * Signing out, and where the browser goes afterwards. Shared by the nav's
 * "Sign out" and Profile's "Sign out and forget this device", so both leave the
 * same way. `forgetDevice` also forgets this browser for 2FA; an ordinary
 * sign-out keeps it remembered.
 */
export function useSignOut() {
  const auth = useAuthStore()
  const router = useRouter()

  async function signOut(forgetDevice = false) {
    await auth.logout(forgetDevice)

    // Where signing in happens depends on the deployment, so sign-out has to make
    // the same choice the router guard makes for a protected route. On a tenant
    // origin backed by a bespoke login subdomain there is no sign-in page here to
    // route to: pushing /login left the user on the tenant host, where the login
    // view has a session-shaped path back out and lands them on the dashboard —
    // signed out, but looking like they never left.
    // Signing out ON the sign-in origin — the case where the tenant subdomain was
    // unreachable and the app is being served from here. There is no other origin
    // to go to, so replace this entry with the sign-in form: `replace`, not
    // `push`, so Back does not return to a dashboard belonging to a session that
    // no longer exists. `signedout=1` marks it as deliberate, which is what stops
    // the login view handing the visitor straight back into a workspace.
    if (isLoginOrigin()) {
      router.replace({ path: '/login', query: { signedout: '1' } })
      return
    }

    const tenant = activeTenantFromHost()
    if (tenant && !isLoginOrigin()) {
      // No `next` and NO tenant, unlike the guard. The guard is resuming an
      // interrupted journey and wants you back where you were; this is an explicit
      // sign-out, and auth.logout() has just cleared the remembered workspace on
      // purpose so the next person on a shared machine meets a clean login.
      // Putting ?t=acme on the URL would hand that straight back.
      // signedout=1: this origin's token is gone, but the SIGN-IN origin still
      // holds the session it minted when the user signed in there. Arriving
      // without saying so, it hands them back to a workspace and the sign-out
      // reads as a no-op.
      const url = loginUrl(undefined, null, true)
      if (url) {
        // replace, not assign: the dashboard we are leaving belongs to a session
        // that no longer exists, and Back must not return to it.
        window.location.replace(url)
        return
      }
    }
    // No subdomain tenancy (bare localhost, an IP), or the host has no label to
    // swap — the in-app form is the only way back in.
    router.replace('/login')
  }

  return { signOut }
}
