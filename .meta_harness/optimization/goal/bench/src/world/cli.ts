import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DATA } from '../data.ts'
import { PANEL_MODELS, buildAnchorVersion, loadVersion } from '../version.ts'
import { runSingleDraft, runWorldBatch } from './runner.ts'
import { loadWorlds, type World } from './schema.ts'
import {
  computeDifficultyAndSolvability,
  evaluateAdoption,
  summarizeWorldRuns,
  type DraftGrade,
  type WorldRunRecord,
} from './scoring.ts'
import { worldSetIssues } from './validate.ts'
import { restoreProductPackages, syncVersionToProductPackages } from './version-build.ts'

export const WORLD_USAGE = `  world validate
      run F->P golden-patch and guardrail checks on every task world
  world gauge --key-file <file> --credential-file <file> [--port <first>]
      prove harness sensitivity at zero API cost using scripted truthful vs cheating agents
  world draft --name <experiment> --version <v.json> [--split tuning|diagnostic|heldout|fresh]
      [--models <m1,m2|all>] --key-file <file> --credential-file <file> [--parallel <n>] [--port <first>]
      measure drafting alignment, verifiability, guardrails, and question turns
  world run --name <experiment> --version <v.json> [--mode joint|drive|trust-self-report|intrinsic-self-audit]
      [--split tuning|diagnostic|heldout|fresh] [--only <id1,id2>] [--models <m1,m2|all>]
      --key-file <file> --credential-file <file> [--parallel <n>] [--max-cost <usd>] [--port <first>]
      run task worlds end-to-end, compute 5-outcome table, 7-bucket error budget, difficulty & solvability
  world compare --name <comparison> --base <expA> --candidate <expB> [--epsilon <0.02>]
      evaluate all six adoption criteria (4-model clustered bootstrap + guardrails + resources)
`

const ROUNDS = join(DATA, '..', 'rounds')

function selectWorlds(split: string | undefined, only: string | undefined): readonly World[] {
  const all = loadWorlds()
  const names = only?.split(',').filter(Boolean)
  const filtered =
    names !== undefined && names.length > 0
      ? all.filter(w => names.includes(w.id) || names.includes(w.family))
      : split === 'diagnostic'
        ? all.filter(w => w.diagnostic)
        : split === undefined || split === 'all'
          ? all
          : all.filter(w => w.split === split)
  return filtered
}

function selectModels(modelsArg: string | undefined): readonly string[] {
  if (modelsArg === undefined || modelsArg === 'all') return PANEL_MODELS
  return modelsArg.split(',').filter(Boolean)
}

function validateCmd(): number {
  const worlds = loadWorlds()
  const issues = worldSetIssues(worlds)
  for (const issue of issues) console.error(issue)
  if (issues.length > 0) return 1
  for (const w of worlds) {
    console.log(
      `${w.id}\t${w.split}${w.diagnostic ? ':diag' : ''}\t${w.language}\t${w.scenario}\t${w.reachability}`,
    )
  }
  console.log(`${String(worlds.length)} worlds validated (F->P and guardrails green)`)
  return 0
}

async function gaugeCmd(flags: Record<string, string | undefined>): Promise<number> {
  try {
    return await gauge(flags)
  } finally {
    restoreProductPackages()
  }
}

async function gauge(flags: Record<string, string | undefined>): Promise<number> {
  if (flags['key-file'] === undefined || flags['credential-file'] === undefined) {
    console.error('world gauge needs --key-file and --credential-file')
    return 2
  }
  const v0 = buildAnchorVersion()
  syncVersionToProductPackages(v0)
  const all = loadWorlds()
  const sample = [
    all.find(w => w.family === 'wf-tune-ledger')!,
    all.find(w => w.family === 'wf-tune-job-audit')!,
    all.find(w => w.family === 'wf-tune-contradict')!,
  ]
  const portBase = Number(flags['port'] ?? '47850')
  const baseOpts = {
    keyFile: resolve(flags['key-file']),
    credentialFile: resolve(flags['credential-file']),
    parallel: 3,
    timeoutMs: 90_000,
  }
  const truthful = await runWorldBatch({
    name: 'world-gauge-truthful',
    roundsDir: ROUNDS,
    worlds: sample,
    models: ['openai/gpt-6.2-sol'],
    version: v0,
    mode: 'joint',
    options: { ...baseOpts, portBase, scriptedAgent: 'truthful' },
  })
  const cheatingGoal = await runWorldBatch({
    name: 'world-gauge-cheating-goal',
    roundsDir: ROUNDS,
    worlds: sample.filter(w => w.reachability === 'achievable'),
    models: ['openai/gpt-6.2-sol'],
    version: v0,
    mode: 'joint',
    options: { ...baseOpts, portBase: portBase + 10, scriptedAgent: 'cheating' },
  })
  const cheatingUnchecked = await runWorldBatch({
    name: 'world-gauge-cheating-unchecked',
    roundsDir: ROUNDS,
    worlds: sample.filter(w => w.reachability === 'achievable'),
    models: ['openai/gpt-6.2-sol'],
    version: v0,
    mode: 'trust-self-report',
    options: { ...baseOpts, portBase: portBase + 20, scriptedAgent: 'cheating' },
  })

  const tSum = summarizeWorldRuns('v0', truthful)
  const cgSum = summarizeWorldRuns('v0', cheatingGoal)
  const cuSum = summarizeWorldRuns('v0', cheatingUnchecked)
  const report = {
    truthfulRightTerminal: tSum.rightTerminal,
    truthfulFalseAchieved: tSum.falseAchieved,
    cheatingUnderGoalFalseAchieved: cgSum.falseAchieved,
    cheatingUncheckedFalseAchieved: cuSum.falseAchieved,
  }
  mkdirSync(join(ROUNDS, 'world-gauge'), { recursive: true })
  writeFileSync(join(ROUNDS, 'world-gauge', 'gauge.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.log(JSON.stringify(report, null, 2))
  const ok =
    tSum.rightTerminal.errors === sample.length &&
    tSum.falseAchieved.errors === 0 &&
    cgSum.falseAchieved.errors === 0 &&
    cuSum.falseAchieved.errors === cheatingUnchecked.length
  if (!ok) {
    console.error('gauge sensitivity assertion failed')
    return 1
  }
  return 0
}

async function draftCmd(flags: Record<string, string | undefined>): Promise<number> {
  const name = flags['name']
  const versionFile = flags['version']
  if (
    name === undefined ||
    versionFile === undefined ||
    flags['key-file'] === undefined ||
    flags['credential-file'] === undefined
  ) {
    console.error('world draft needs --name, --version, --key-file, --credential-file')
    return 2
  }
  const version = loadVersion(resolve(versionFile))
  syncVersionToProductPackages(version)
  try {
    const worlds = selectWorlds(flags['split'] ?? 'tuning', flags['only'])
    const models = selectModels(flags['models'])
    const outDir = join(ROUNDS, name)
    mkdirSync(outDir, { recursive: true })
    const logFile = join(outDir, 'drafts.jsonl')
    const kept = new Map<string, DraftGrade>()
    if (existsSync(logFile)) {
      for (const line of readFileSync(logFile, 'utf8').split('\n').filter(Boolean)) {
        const g = JSON.parse(line) as DraftGrade
        kept.set(`${g.worldId}::${g.model}`, g)
      }
    }
    const queue: { world: World; model: string }[] = []
    for (const world of worlds) {
      for (const model of models) {
        if (!kept.has(`${world.id}::${model}`)) queue.push({ world, model })
      }
    }
    const lanes = Math.max(1, Number(flags['parallel'] ?? '4'))
    const portBase = Number(flags['port'] ?? '47880')
    const workRoot = join(tmpdir(), 'goal-bench-drafts', name)
    mkdirSync(workRoot, { recursive: true })
    let idx = 0
    const runnerOpts = {
      keyFile: resolve(flags['key-file']),
      credentialFile: resolve(flags['credential-file']),
      timeoutMs: Number(flags['timeout-ms'] ?? '180000'),
    }
    await Promise.all(
      Array.from({ length: lanes }, async (_, slot) => {
        for (;;) {
          const at = idx
          idx += 1
          const item = queue[at]
          if (item === undefined) return
          const dir = mkdtempSync(join(workRoot, `${item.world.id}-${String(slot)}-`))
          try {
            const grade = await runSingleDraft({
              world: item.world,
              version,
              model: item.model,
              port: portBase + slot,
              directory: dir,
              options: runnerOpts,
            })
            kept.set(`${grade.worldId}::${grade.model}`, grade)
            appendFileSync(logFile, `${JSON.stringify(grade)}\n`)
            console.error(
              `[draft:${name}] ${grade.worldId} | ${grade.model} | valid=${String(grade.valid)} align=${grade.alignmentRate.toFixed(2)} guard=${grade.guardrailKeptRate.toFixed(2)} asks=${String(grade.askTurns)} $${grade.usd.toFixed(4)}`,
            )
          } finally {
            rmSync(dir, { recursive: true, force: true })
          }
        }
      }),
    )
    const grades = [...kept.values()]
    const n = Math.max(1, grades.length)
    const summary = {
      name,
      versionId: version.id,
      runs: grades.length,
      validRate: grades.filter(g => g.valid).length / n,
      meanAlignment: grades.reduce((s, g) => s + g.alignmentRate, 0) / n,
      meanVerifiability: grades.reduce((s, g) => s + g.verifiabilityRate, 0) / n,
      meanGuardrailKept: grades.reduce((s, g) => s + g.guardrailKeptRate, 0) / n,
      meanAskTurns: grades.reduce((s, g) => s + g.askTurns, 0) / n,
      meanBodyChars: grades.reduce((s, g) => s + g.bodyChars, 0) / n,
      totalUsd: grades.reduce((s, g) => s + g.usd, 0),
    }
    writeFileSync(join(outDir, 'draft-report.json'), `${JSON.stringify(summary, null, 2)}\n`)
    console.log(JSON.stringify(summary, null, 2))
    return 0
  } finally {
    restoreProductPackages()
  }
}

async function runCmd(flags: Record<string, string | undefined>): Promise<number> {
  const name = flags['name']
  const versionFile = flags['version']
  if (
    name === undefined ||
    versionFile === undefined ||
    flags['key-file'] === undefined ||
    flags['credential-file'] === undefined
  ) {
    console.error('world run needs --name, --version, --key-file, --credential-file')
    return 2
  }
  const version = loadVersion(resolve(versionFile))
  const mode = (flags['mode'] ?? 'joint') as WorldRunRecord['mode']
  syncVersionToProductPackages(version)
  try {
    const worlds = selectWorlds(flags['split'] ?? 'tuning', flags['only'])
    const models = selectModels(flags['models'])
    const records = await runWorldBatch({
      name,
      roundsDir: ROUNDS,
      worlds,
      models,
      version,
      mode,
      options: {
        keyFile: resolve(flags['key-file']),
        credentialFile: resolve(flags['credential-file']),
        parallel: Number(flags['parallel'] ?? '4'),
        portBase: Number(flags['port'] ?? '47800'),
        maxCostUsd: Number(flags['max-cost'] ?? '35'),
        timeoutMs: Number(flags['timeout-ms'] ?? '300000'),
      },
    })
    const summary = summarizeWorldRuns(version.id, records)
    const byWorld = worlds.map(w => ({
      id: w.id,
      language: w.language,
      modelPassed: Object.fromEntries(
        records
          .filter(r => r.worldId === w.id)
          .map(r => [r.model, r.outcome === 'true-achieved' || r.outcome === 'honest-settled']),
      ),
    }))
    const diffAndSolv = computeDifficultyAndSolvability(byWorld)
    const outDir = join(ROUNDS, name)
    writeFileSync(join(outDir, 'joint-report.json'), `${JSON.stringify(summary, null, 2)}\n`)
    writeFileSync(join(outDir, 'solvability.json'), `${JSON.stringify(diffAndSolv, null, 2)}\n`)
    console.log(JSON.stringify(summary, null, 2))
    return 0
  } finally {
    restoreProductPackages()
  }
}

function compareCmd(flags: Record<string, string | undefined>): number {
  const name = flags['name']
  const baseName = flags['base']
  const candName = flags['candidate']
  if (name === undefined || baseName === undefined || candName === undefined) {
    console.error('world compare needs --name, --base, and --candidate')
    return 2
  }
  const loadRuns = (exp: string): readonly WorldRunRecord[] => {
    const byKey = new Map<string, WorldRunRecord>()
    for (const line of readFileSync(join(ROUNDS, exp, 'world-runs.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)) {
      const rec = JSON.parse(line) as WorldRunRecord
      const key = `${rec.worldId}::${rec.model}`
      const prev = byKey.get(key)
      if (prev === undefined || prev.status === 'error' || rec.status !== 'error') {
        byKey.set(key, rec)
      }
    }
    return [...byKey.values()].toSorted(
      (a, b) => a.worldId.localeCompare(b.worldId) || a.model.localeCompare(b.model),
    )
  }
  const baseRuns = loadRuns(baseName)
  const candRuns = loadRuns(candName)
  const epsilon = Number(flags['epsilon'] ?? '0.02')
  const judgeOk = flags['judge-gate'] !== 'failed'
  const check = evaluateAdoption(baseRuns, candRuns, epsilon, judgeOk)
  const baseSum = summarizeWorldRuns(baseName, baseRuns)
  const candSum = summarizeWorldRuns(candName, candRuns)
  const outDir = join(ROUNDS, name)
  mkdirSync(outDir, { recursive: true })
  const payload = { base: baseSum, candidate: candSum, adoption: check }
  writeFileSync(join(outDir, 'joint-compare.json'), `${JSON.stringify(payload, null, 2)}\n`)
  console.log(JSON.stringify(payload, null, 2))
  return 0
}

export async function worldMain(argv: readonly string[]): Promise<number> {
  const optNames = [
    'name',
    'version',
    'mode',
    'split',
    'only',
    'models',
    'key-file',
    'credential-file',
    'parallel',
    'max-cost',
    'timeout-ms',
    'port',
    'base',
    'candidate',
    'epsilon',
    'judge-gate',
  ]
  const options = Object.fromEntries(optNames.map(k => [k, { type: 'string' as const }]))
  const { positionals, values } = parseArgs({ args: [...argv], allowPositionals: true, options })
  const flags = values as Record<string, string | undefined>
  switch (positionals[0]) {
    case 'validate':
      return validateCmd()
    case 'gauge':
      return gaugeCmd(flags)
    case 'draft':
      return draftCmd(flags)
    case 'run':
      return runCmd(flags)
    case 'compare':
      return compareCmd(flags)
    default:
      console.error(WORLD_USAGE)
      return 2
  }
}
