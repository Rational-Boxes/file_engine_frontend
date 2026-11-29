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

/**
 * A `<input type="datetime-local">` value ("2026-11-29T10:30", the browser's
 * own zone, no offset) as an ISO 8601 instant for the audit API.
 *
 * Sent raw, the zone-less value was read as UTC by the server, shifting every
 * search by the browser's UTC offset (S8). `endOfMinute` makes a `to` bound
 * include the whole minute it names (10:30 means up to 10:30:59.999), which
 * the raw value also dropped. Empty or unparseable input gives '' so the
 * filter is simply not sent.
 */
export function localToIso(value: string, endOfMinute = false): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  if (endOfMinute) d.setSeconds(59, 999)
  return d.toISOString()
}
