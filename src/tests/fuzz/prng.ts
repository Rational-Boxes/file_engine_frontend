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

// Seeded random input for the fuzz suites (src/tests/fuzz/*.fuzz.test.ts).
//
//   FUZZ_ITERATIONS  iterations per target (default 200; component targets
//                    use a fraction of it, see `iterations(scale)`)
//   FUZZ_SEED        PRNG seed (default 0x5eed2026). Every failure message
//                    carries the seed and the iteration, so
//                    FUZZ_SEED=<seed> reproduces it exactly.
//
// No dependencies: mulberry32 is enough for input generation.

export const SEED = Number(process.env.FUZZ_SEED ?? 0x5eed2026) >>> 0

export function iterations(scale = 1): number {
  const n = Number(process.env.FUZZ_ITERATIONS ?? 200)
  const base = Number.isFinite(n) && n > 0 ? Math.floor(n) : 200
  return Math.max(1, Math.floor(base * scale))
}

export type Rng = {
  next(): number
  int(lo: number, hi: number): number
  pick<T>(xs: readonly T[]): T
  bool(p?: number): boolean
  string(max?: number, alphabet?: string): string
}

export function rng(seed = SEED): Rng {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1))
  const pick = <T>(xs: readonly T[]) => xs[int(0, xs.length - 1)]
  const bool = (p = 0.5) => next() < p
  const string = (max = 24, alphabet = PRINTABLE) => {
    const n = int(0, max)
    let s = ''
    for (let i = 0; i < n; i++) s += alphabet[int(0, alphabet.length - 1)]
    return s
  }
  return { next, int, pick, bool, string }
}

const PRINTABLE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.~/\\:@?#%&=+ '

/** Deliberately hostile strings: every fuzz target mixes these in. */
export const NASTY_STRINGS: readonly string[] = [
  '', ' ', '\t', '\n', '\r\n', '\0', 'a\0b', '\u0000/etc/passwd',
  'x'.repeat(100_000),                                  // very long
  '\ud800', 'a\udfffb', '\udc00\ud800',                 // lone surrogates (invalid UTF-16 / not UTF-8 encodable)
  'ÿþ', '�', '﻿bom',
  '../', '../../etc/passwd', '/..', '/../..', '%2e%2e/', '%2e%2e%2f', '..%2f..%2f', '..\\..\\',
  '/', '//', '///', '//evil.example', '/\\evil.example', '\\\\evil.example', '/%2F/evil.example',
  'https://evil.example/', 'javascript:alert(1)', 'data:text/html,<script>1</script>',
  '<script>alert(1)</script>', '"><img src=x onerror=1>', "'", '"', '&amp;', '`',
  'аdmin', 'ΑDMIN', 'admіn', 'ａｄｍｉｎ', '‮evil', 'é', '​',     // homoglyphs, bidi, ZW
  'NaN', 'Infinity', '-Infinity', '-1', '0', '-0', '1e400', '9007199254740993',
  '18446744073709551616', '9223372036854775808', '0x10', '1_000', ' 7 ', '+5',
  'null', 'undefined', 'true', '[]', '{}', '{"a":', '%', '%E0%A4%A', '%ZZ',
]

/** Deliberately out-of-range numbers. */
export const NASTY_NUMBERS: readonly number[] = [
  0, -0, -1, 1, -(2 ** 31), 2 ** 31, 2 ** 32, 2 ** 53, 2 ** 53 + 2, 2 ** 63, 2 ** 64, -(2 ** 63),
  Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, Number.MAX_VALUE, Number.MIN_VALUE, -Number.MAX_VALUE,
  NaN, Infinity, -Infinity, 0.5, -0.5, 1023.9999, 1024, 1024 ** 4 - 1, 1e-300,
]

/** Wrong types where a string or number is expected. */
export const WRONG_TYPES: readonly unknown[] = [
  null, undefined, [], ['/dashboard'], {}, { toString: () => '/x' }, 42, true, () => '/x',
  Symbol.for('s'), 10n, deepJson(200),
]

/** JSON nested `depth` deep: {"a":{"a":...}} */
export function deepJson(depth: number): unknown {
  let v: unknown = 1
  for (let i = 0; i < depth; i++) v = { a: v }
  return v
}

/** A random string, a nasty one, or a random mix of both. */
export function anyString(r: Rng): string {
  const k = r.int(0, 3)
  if (k === 0) return r.pick(NASTY_STRINGS)
  if (k === 1) return r.string(40)
  return r.string(8) + r.pick(NASTY_STRINGS).slice(0, 200) + r.string(8)
}

export function anyNumber(r: Rng): number {
  const k = r.int(0, 3)
  if (k === 0) return r.pick(NASTY_NUMBERS)
  if (k === 1) return r.int(0, 2 ** 31)
  if (k === 2) return r.next() * 1024 ** r.int(0, 6)
  return -r.next() * 1e6
}

/** Label for a failure message: enough to reproduce it. */
export function where(name: string, i: number, input: unknown): string {
  let shown: string
  try {
    shown = typeof input === 'string' ? JSON.stringify(input.length > 120 ? input.slice(0, 120) + `…(${input.length})` : input)
      : typeof input === 'bigint' || typeof input === 'symbol' ? String(input)
      : JSON.stringify(input, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v))?.slice(0, 200) ?? String(input)
  } catch { shown = String(input) }
  return `${name} FUZZ_SEED=${SEED} iteration=${i} input=${shown}`
}
