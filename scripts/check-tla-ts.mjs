#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TLA_BIN = join(ROOT, 'node_modules', '.bin', 'tla')
const SEARCH_ROOTS = ['packages', 'apps']

function usage() {
  console.log(`Usage: node scripts/check-tla-ts.mjs [options] [files...]
Options:
  --base <ref>    Run only *.tla.ts models belonging to members changed since <ref>
  --list          Print matched *.tla.ts models without running them
  --help          Show this help`)
}

function walkVerificationModels(dir, found) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'tmp') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkVerificationModels(full, found)
    } else if (entry.isFile() && entry.name.endsWith('.tla.ts') && dir.endsWith('/verification')) {
      found.push(full)
    }
  }
}

function discoverAllModels() {
  const found = []
  for (const root of SEARCH_ROOTS) walkVerificationModels(join(ROOT, root), found)
  return found.sort()
}

function memberRootOf(relPath) {
  const parts = relPath.split('/')
  if (parts[0] === 'packages' && parts.length >= 3) return `${parts[0]}/${parts[1]}/${parts[2]}`
  if (parts[0] === 'apps' && parts.length >= 2) return `${parts[0]}/${parts[1]}`
  return null
}

function changedMembersSince(base) {
  const mergeBase = spawnSync('git', ['merge-base', 'HEAD', base], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  const anchor = mergeBase.status === 0 ? mergeBase.stdout.trim() : base
  const diff = spawnSync('git', ['diff', '--name-only', anchor], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  if (diff.status !== 0) {
    console.error(`git diff failed for base ${base}: ${diff.stderr.trim()}`)
    process.exit(2)
  }
  const untracked = spawnSync('git', ['ls-files', '--others', '--exclude-standard'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  const files = [...diff.stdout.split('\n'), ...(untracked.stdout ?? '').split('\n')].filter(
    Boolean,
  )
  const members = new Set()
  for (const file of files) {
    const member = memberRootOf(file)
    if (member !== null) members.add(member)
  }
  return members
}

function cleanupTraces(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('Program_TTrace_')) rmSync(join(dir, entry), { force: true })
  }
}

/** A counterexample that takes no step shows what the model starts from, not what the broken rule does. */
function noStepTaken(output, states) {
  if (/is violated by the initial state/u.test(output))
    return 'it is broken before its first step: a variable without a value starts as any'
  return /^State 2:/mu.test(output) ? null : `it has no counterexample of a step (${states} states)`
}

function runModel(modelPath) {
  const rel = relative(ROOT, modelPath)
  const expectFail = rel.includes('/bad-') || rel.endsWith('.bad.tla.ts')
  const start = Date.now()
  // With several workers tla 0.0.22 counts states twice, and now and then stands still or crashes.
  const result = spawnSync(TLA_BIN, ['-workers', '1', modelPath], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, '--conditions=source'].filter(Boolean).join(' '),
    },
  })
  cleanupTraces(dirname(modelPath))
  const elapsedMs = Date.now() - start
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
  // The first ones are of its reports on the way.
  const states = [...output.matchAll(/(\d+)\s+distinct states found/g)].at(-1)?.[1] ?? '?'
  const violated =
    /Invariant .* is violated/u.test(output) ||
    /The first argument of Assert evaluated to FALSE/u.test(output)
  const started = Number(
    /(\d+)(?: distinct)? (?:initial )?states? (?:generated|\.\.\.)/u.exec(output)?.[1] ?? 0,
  )
  const isRefuted = result.status !== 0 && violated
  // What the tool itself cannot run fails with an Assert too: that is no violation a bad-* model was to show.
  const unsupported = /"tla-ts can't /u.test(output) ? 'tla-ts cannot run something in it' : null
  const unproven = isRefuted ? (unsupported ?? noStepTaken(output, states)) : null
  const passed = expectFail ? isRefuted && unproven === null : result.status === 0 && !violated
  return {
    rel,
    expectFail,
    passed,
    unproven,
    started,
    status: result.status,
    states,
    elapsedMs,
    output,
  }
}

function parseArgs(argv) {
  let base = null
  let listOnly = false
  const explicit = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') continue
    if (arg === '--help' || arg === '-h') {
      usage()
      process.exit(0)
    } else if (arg === '--list') {
      listOnly = true
    } else if (arg === '--base') {
      base = argv[i + 1] ?? null
      i += 1
      if (!base) {
        console.error('--base requires a git ref')
        process.exit(2)
      }
    } else if (arg.startsWith('-')) {
      console.error(`Unknown option: ${arg}`)
      process.exit(2)
    } else {
      const full = resolve(ROOT, arg)
      if (!existsSync(full) || !statSync(full).isFile()) {
        console.error(`Model file not found: ${arg}`)
        process.exit(2)
      }
      explicit.push(full)
    }
  }
  return { base, listOnly, explicit }
}

function main() {
  const { base, listOnly, explicit } = parseArgs(process.argv.slice(2))
  if (!existsSync(TLA_BIN)) {
    console.error(`tla binary not found at ${TLA_BIN}; run pnpm install first`)
    process.exit(2)
  }
  let models = explicit.length > 0 ? explicit : discoverAllModels()
  if (explicit.length === 0 && base !== null) {
    const members = changedMembersSince(base)
    models = models.filter(model => {
      const member = memberRootOf(relative(ROOT, model))
      return member !== null && members.has(member)
    })
  }
  if (listOnly) {
    for (const model of models) console.log(relative(ROOT, model))
    return
  }
  if (models.length === 0) {
    console.log('tla-ts: 0 models in scope')
    return
  }
  let failures = 0
  for (const model of models) {
    const res = runModel(model)
    const tag = res.expectFail ? 'NEG' : 'POS'
    if (res.passed) {
      const starts = res.started > 1 ? `, from ${res.started} initial ones` : ''
      console.log(
        `PASS [${tag}] ${res.rel} (${res.states} distinct states${starts}, ${res.elapsedMs}ms)`,
      )
    } else {
      failures += 1
      console.error(
        `FAIL [${tag}] ${res.rel} (exit=${res.status}, states=${res.states}, ${res.elapsedMs}ms)`,
      )
      if (res.expectFail && res.unproven !== null) console.error(`  not refuted: ${res.unproven}`)
      console.error(res.output.trim().split('\n').slice(-20).join('\n'))
    }
  }
  if (failures > 0) {
    console.error(`tla-ts: ${failures}/${models.length} model(s) failed`)
    process.exit(1)
  }
  console.log(`tla-ts: ${models.length}/${models.length} model(s) passed`)
}

main()
