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

// Unit tests must not reach a real network.
//
// Found 2026-12-30: mounting anything that uses useCapabilities fired seven
// real XHRs (/csai/v1/capabilities, /share/v1/links, /discuss/whoami, …) at
// jsdom's origin, http://localhost:3000 — which is the Vite dev server's port,
// and the dev server proxies those paths to the live services. With the stack
// down they failed (ECONNREFUSED, the "AggregateError" noise on stderr) and the
// optional services read as absent; with `npm run dev` running they would have
// ANSWERED, and every capability-dependent assertion in ~20 files would have
// been measured against whatever the developer's stack happened to say.
//
// This makes the stack-down outcome the only outcome: an un-mocked XHR fails
// with a network error on the next tick, and an un-stubbed fetch rejects, the
// way a refused connection does — but without a socket. Tests that want a
// response still mock the service, stub fetch (vi.stubGlobal), or replace
// XMLHttpRequest, exactly as before.
//
// FE_TEST_NETWORK_LOG=1 prints each blocked request, to find who made it.

const log = (kind: string, url: unknown) => {
  if (process.env.FE_TEST_NETWORK_LOG) {
    // eslint-disable-next-line no-console
    console.warn(`[blockNetwork] blocked ${kind} ${String(url)}`)
  }
}

export const blockedRequests: string[] = []

if (typeof XMLHttpRequest !== 'undefined') {
  const proto = XMLHttpRequest.prototype as XMLHttpRequest & { __feUrl?: string }
  const open = proto.open
  proto.open = function (this: XMLHttpRequest & { __feUrl?: string }, ...args: unknown[]) {
    this.__feUrl = `${String(args[0])} ${String(args[1])}`
    return (open as (...a: unknown[]) => void).apply(this, args)
  } as typeof proto.open
  proto.send = function (this: XMLHttpRequest & { __feUrl?: string }) {
    const what = this.__feUrl ?? '(unknown)'
    blockedRequests.push(what)
    log('XHR', what)
    setTimeout(() => {
      this.dispatchEvent(new ProgressEvent('error'))
      this.dispatchEvent(new ProgressEvent('loadend'))
    }, 0)
  }
}

const realFetch = globalThis.fetch
if (typeof realFetch === 'function') {
  const blocked = ((input: unknown) => {
    const url = typeof input === 'string' ? input : (input as { url?: string })?.url ?? String(input)
    blockedRequests.push(`fetch ${url}`)
    log('fetch', url)
    return Promise.reject(new TypeError('Failed to fetch (network blocked in unit tests)'))
  }) as typeof fetch
  globalThis.fetch = blocked
  if (typeof window !== 'undefined') window.fetch = blocked
}
