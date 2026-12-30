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

// The network block (src/tests/setup/blockNetwork.ts) is what keeps unit
// results independent of whether a dev server is listening on :3000. Prove it
// with a server that IS listening: nothing may reach it.

import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import { createServer, type Server } from 'node:http'
import axios from 'axios'

let server: Server
let port = 0
let hits = 0

beforeAll(async () => {
  server = createServer((_req, res) => { hits += 1; res.end('{"ok":true}') })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  port = (server.address() as { port: number }).port
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))

describe('unit tests cannot reach a live service', () => {
  it('an axios (XHR) request to a listening server fails as a network error', async () => {
    await expect(axios.get(`http://127.0.0.1:${port}/v1/capabilities`)).rejects.toMatchObject({
      code: 'ERR_NETWORK',
    })
    expect(hits).toBe(0)
  })

  it('a fetch to a listening server rejects', async () => {
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow(/network blocked/)
    expect(hits).toBe(0)
  })
})
