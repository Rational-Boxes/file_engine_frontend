#!/usr/bin/env node
// Curated mutation harness: apply one mutant at a time, run only the tests that
// should catch it, record killed/survived, ALWAYS restore the original bytes.
//
//   node scripts/mutation/run.mjs            # every case
//   node scripts/mutation/run.mjs M03 M17    # just these
//
// Refuses to start if any target file has uncommitted changes (a mutant must
// never be confused with, or overwrite, real work). Exit code 1 if any mutant
// survived or a case is malformed.

import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import cases from './cases.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const only = new Set(process.argv.slice(2))
const selected = cases.filter((c) => !only.size || only.has(c.id))

// Refuse on a dirty target.
const files = [...new Set(selected.map((c) => c.file))]
const dirty = execFileSync('git', ['status', '--porcelain', '--', ...files], { cwd: root, encoding: 'utf8' }).trim()
if (dirty) {
  console.error(`refusing: target files have uncommitted changes:\n${dirty}`)
  process.exit(2)
}

// Validate every case up front so a typo is not reported as "survived".
let malformed = 0
for (const c of selected) {
  const src = readFileSync(resolve(root, c.file), 'utf8')
  const n = src.split(c.from).length - 1
  if (n !== 1) { console.error(`${c.id}: 'from' occurs ${n} times in ${c.file} (must be exactly 1)`); malformed++ }
}
if (malformed) process.exit(1)

let current = null // { path, bytes } while a mutant is applied
const restore = () => { if (current) { writeFileSync(current.path, current.bytes); current = null } }
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { restore(); process.exit(130) })
process.on('exit', restore)

const results = []
for (const c of selected) {
  const path = resolve(root, c.file)
  const bytes = readFileSync(path)
  current = { path, bytes }
  let outcome
  try {
    writeFileSync(path, bytes.toString('utf8').replace(c.from, () => c.to))
    const t0 = Date.now()
    const r = spawnSync('npx', ['vitest', 'run', '--reporter=dot', ...c.tests], {
      cwd: root, encoding: 'utf8', timeout: c.timeoutMs ?? 180_000,
      env: { ...process.env, FUZZ_ITERATIONS: process.env.FUZZ_ITERATIONS ?? '60' },
    })
    const secs = ((Date.now() - t0) / 1000).toFixed(1)
    if (r.error && r.error.code === 'ETIMEDOUT') outcome = `killed (timeout ${secs}s)`
    else if (r.status === 0) outcome = 'SURVIVED'
    else {
      const m = /Tests\s+(\d+) failed/.exec(r.stdout + r.stderr)
      outcome = `killed (${m ? m[1] + ' failed' : 'exit ' + r.status}, ${secs}s)`
    }
  } finally {
    restore()
  }
  results.push({ id: c.id, file: c.file, what: c.what, outcome })
  console.log(`${c.id}  ${outcome.padEnd(26)}  ${c.file}  — ${c.what}`)
}

const survived = results.filter((r) => r.outcome === 'SURVIVED')
console.log(`\n${results.length - survived.length}/${results.length} killed, ${survived.length} survived`)
const left = execFileSync('git', ['diff', '--stat', '--', ...files], { cwd: root, encoding: 'utf8' }).trim()
if (left) { console.error(`WARNING: source files differ after the run:\n${left}`); process.exit(3) }
process.exit(survived.length ? 1 : 0)
