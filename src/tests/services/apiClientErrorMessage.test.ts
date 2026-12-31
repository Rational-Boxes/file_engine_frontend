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

import { describe, it, expect } from 'vitest'
import { AxiosError, AxiosHeaders } from 'axios'
import { errorMessage } from '@/services/apiClient'

function axiosErr(status: number, data: unknown): AxiosError {
  const config = { headers: new AxiosHeaders() }
  return new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST', config,
    {}, { status, statusText: '', headers: {}, config, data })
}

describe('errorMessage', () => {
  it("reads the bridge's {error}", () => {
    expect(errorMessage(axiosErr(403, { error: 'admin role required' }))).toBe('admin role required')
  })
  it("reads FastAPI's string detail (ldap_manager and the other services)", () => {
    expect(errorMessage(axiosErr(400, { detail: 'erasure_admin: reserved or system role, cannot be created' })))
      .toBe('erasure_admin: reserved or system role, cannot be created')
  })
  it('reads an object detail by message, reason, then error', () => {
    expect(errorMessage(axiosErr(409, { detail: { code: 'x', message: 'someone else saved first' } })))
      .toBe('someone else saved first')
    expect(errorMessage(axiosErr(403, { detail: { error: 'feature_not_in_plan' } }))).toBe('feature_not_in_plan')
  })
  it('reads the first message of a 422 validation list', () => {
    expect(errorMessage(axiosErr(422, { detail: [{ loc: ['body', 'uid'], msg: 'Field required' }] })))
      .toBe('Field required')
  })
  it("falls back to axios's message, then the fallback", () => {
    expect(errorMessage(axiosErr(500, '<html>oops</html>'))).toBe('Request failed with status code 500')
    expect(errorMessage(axiosErr(500, { detail: 42 }))).toBe('Request failed with status code 500')
    expect(errorMessage('not an error', 'Could not save')).toBe('Could not save')
  })
})
