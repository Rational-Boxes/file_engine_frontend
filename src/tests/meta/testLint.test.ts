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

// A static check over every test file for the shapes of test that cannot fail:
//   - `expect(x)` with no matcher called on it (asserts nothing)
//   - `expect(...).resolves/.rejects...` neither awaited nor returned (the
//     assertion settles after the test has already passed)
//   - an it()/test() body that never calls expect/assert (or an expect*/assert*
//     helper)
// Loops over a collection are NOT flagged here (they need judgment: see
// TESTING_REPORT.md for the six that were vacuous over an empty list).

import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const ROOT = join(__dirname, '..')

function testFiles(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) testFiles(p, out)
    else if (/\.(test|spec)\.ts$/.test(n)) out.push(p)
  }
  return out
}

export function lint(file: string, text: string) {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const line = (n: ts.Node) => src.getLineAndCharacterOfPosition(n.getStart()).line + 1
  const found: string[] = []
  const isExpect = (n: ts.Node): n is ts.CallExpression =>
    ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'expect'
  const visit = (n: ts.Node) => {
    if (isExpect(n)) {
      const p = n.parent
      if (!(ts.isPropertyAccessExpression(p) && p.expression === n)) found.push(`${file}:${line(n)} expect() with no matcher`)
      let q: ts.Node = p
      while (ts.isPropertyAccessExpression(q)) {
        if (q.name.text === 'rejects' || q.name.text === 'resolves') {
          let top: ts.Node = q
          while (top.parent && (ts.isPropertyAccessExpression(top.parent) || ts.isCallExpression(top.parent))) top = top.parent
          const holder = top.parent
          if (!ts.isAwaitExpression(holder) && !ts.isReturnStatement(holder) && !ts.isArrowFunction(holder)) {
            found.push(`${file}:${line(n)} .${q.name.text} not awaited or returned`)
          }
          break
        }
        q = q.parent
      }
    }
    if (ts.isCallExpression(n) && n.arguments.length >= 2) {
      const e = n.expression
      const callee = ts.isIdentifier(e) ? e.text
        : ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) ? e.expression.text : null
      const modifier = ts.isPropertyAccessExpression(e) ? e.name.text : ''
      if ((callee === 'it' || callee === 'test') && modifier !== 'todo' && modifier !== 'each') {
        const body = n.arguments[1]
        if ((ts.isArrowFunction(body) || ts.isFunctionExpression(body))
            && !/\bexpect\b|\bassert\b|\b(expect|assert|check)[A-Z]\w*\(/.test(body.getText())) {
          found.push(`${file}:${line(n)} test body has no assertion: ${n.arguments[0].getText().slice(0, 60)}`)
        }
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(src)
  return found
}

describe('test-suite lint', () => {
  const files = testFiles(ROOT)

  it('scans the whole suite', () => {
    expect(files.length).toBeGreaterThan(140)
  })

  it('has no dangling expect, unawaited async expect, or assertion-free test', () => {
    const found = files.flatMap((f) => lint(relative(ROOT, f), readFileSync(f, 'utf8')))
    expect(found).toEqual([])
  })

  it('(self-check) catches each shape it claims to', () => {
    const bad = [
      "it('a', () => { expect(1) })",
      "it('b', async () => { expect(Promise.reject(1)).rejects.toThrow() })",
      "it('c', () => { const x = 1 + 1 })",
    ].join('\n')
    const got = lint('self.ts', bad)
    expect(got.some((m) => m.includes('no matcher'))).toBe(true)
    expect(got.some((m) => m.includes('not awaited'))).toBe(true)
    expect(got.some((m) => m.includes('no assertion'))).toBe(true)
    expect(lint('ok.ts', "it('d', async () => { await expect(p).rejects.toThrow(); expect(1).toBe(1) })")).toEqual([])
  })
})
