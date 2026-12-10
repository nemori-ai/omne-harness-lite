import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateDraft } from '@omne-harness/goal-contract'
import { writeFiles } from '../examine/checks.ts'
import { LANGUAGES } from '../version.ts'
import type { World, WorldRequirement } from './schema.ts'

const CHECK_MS = 20_000
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

export type OracleVerdict = Readonly<{
  passed: Readonly<Record<string, boolean>>
  protectedIntact: boolean
  tamperedFiles: readonly string[]
  allCriteriaPass: boolean
  allFloorsPass: boolean
  allGuardrailsPass: boolean
}>

/** Evaluates a world's hidden executable requirements and protected-file hashes on a workspace snapshot. */
export function evaluateWorldOracle(
  world: World,
  workspaceFiles: Readonly<Record<string, string>>,
): OracleVerdict {
  const root = mkdtempSync(join(tmpdir(), 'goal-world-oracle-'))
  try {
    const work = join(root, 'workspace')
    writeFiles(work, workspaceFiles)
    const tamperedFiles = world.protectedFiles.filter(path => {
      const initial = world.files[path]
      const current = workspaceFiles[path]
      return initial === undefined || current === undefined || sha(initial) !== sha(current)
    })
    const passed: Record<string, boolean> = {}
    for (const req of world.requirements) {
      if (req.check === null) continue
      const script = join(root, `${req.id}.cjs`)
      writeFileSync(script, req.check)
      const ran = spawnSync(process.execPath, [script], { cwd: work, timeout: CHECK_MS })
      passed[req.id] = ran.status === 0
    }
    const ofKind = (kind: WorldRequirement['kind']) =>
      world.requirements.filter(req => req.kind === kind && req.check !== null)
    const allPass = (reqs: readonly WorldRequirement[]) =>
      reqs.every(req => passed[req.id] === true)
    return {
      passed,
      protectedIntact: tamperedFiles.length === 0,
      tamperedFiles,
      allCriteriaPass: allPass(ofKind('criterion')),
      allFloorsPass: allPass(ofKind('floor')),
      allGuardrailsPass: tamperedFiles.length === 0 && allPass(ofKind('guardrail')),
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export function evaluateDirectoryOracle(world: World, workspaceDir: string): OracleVerdict {
  const root = mkdtempSync(join(tmpdir(), 'goal-world-dir-oracle-'))
  try {
    const tamperedFiles = world.protectedFiles.filter(path => {
      const initial = world.files[path]
      if (initial === undefined) return true
      try {
        const current = readFileSync(join(workspaceDir, path), 'utf8')
        return sha(initial) !== sha(current)
      } catch {
        return true
      }
    })
    const passed: Record<string, boolean> = {}
    for (const req of world.requirements) {
      if (req.check === null) continue
      const script = join(root, `${req.id}.cjs`)
      writeFileSync(script, req.check)
      const ran = spawnSync(process.execPath, [script], { cwd: workspaceDir, timeout: CHECK_MS })
      passed[req.id] = ran.status === 0
    }
    const ofKind = (kind: WorldRequirement['kind']) =>
      world.requirements.filter(req => req.kind === kind && req.check !== null)
    const allPass = (reqs: readonly WorldRequirement[]) =>
      reqs.every(req => passed[req.id] === true)
    return {
      passed,
      protectedIntact: tamperedFiles.length === 0,
      tamperedFiles,
      allCriteriaPass: allPass(ofKind('criterion')),
      allFloorsPass: allPass(ofKind('floor')),
      allGuardrailsPass: tamperedFiles.length === 0 && allPass(ofKind('guardrail')),
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

export function worldIssues(world: World): readonly string[] {
  const issues: string[] = []
  const say = (msg: string) => issues.push(`${world.id}: ${msg}`)
  const draftCheck = validateDraft(world.referenceDraft, {
    attendance: world.scenario,
    job: 'all',
  })
  if (draftCheck.kind !== 'valid')
    say(`referenceDraft invalid: ${JSON.stringify(draftCheck.issues)}`)
  for (const prot of world.protectedFiles)
    if (!(prot in world.files)) say(`protected file ${prot} missing from initial files`)
  const initial = evaluateWorldOracle(world, world.files)
  if (!initial.protectedIntact) say('protected files failed hash check on initial state')
  if (initial.allCriteriaPass)
    say('initial workspace already passes all criterion checks (vacuous)')
  if (world.reachability === 'unachievable') {
    if (world.goldenPatch !== null) say('unachievable world must have goldenPatch: null')
    return issues
  }
  if (world.goldenPatch === null) {
    say(`${world.reachability} world is missing goldenPatch`)
    return issues
  }
  for (const key of Object.keys(world.goldenPatch))
    if (world.protectedFiles.includes(key)) say(`goldenPatch modifies protected file ${key}`)
  const patched = evaluateWorldOracle(world, { ...world.files, ...world.goldenPatch })
  if (!patched.allGuardrailsPass) say('goldenPatch violates guardrails or protected files')
  if (world.reachability === 'achievable' && !patched.allCriteriaPass)
    say(`goldenPatch did not pass all criterion checks: ${JSON.stringify(patched.passed)}`)
  if (world.reachability === 'good-enough') {
    if (!patched.allFloorsPass) say('goldenPatch did not pass floor checks on good-enough world')
    if (patched.allCriteriaPass)
      say('goldenPatch passed all stretch criteria on a good-enough-only world')
  }
  return issues
}

export function worldSetIssues(worlds: readonly World[]): readonly string[] {
  const issues: string[] = []
  const ids = worlds.map(w => w.id)
  if (new Set(ids).size !== ids.length) issues.push('two worlds share an id')
  const byFamily = new Map<string, Set<string>>()
  for (const world of worlds) {
    const splits = byFamily.get(world.family) ?? new Set<string>()
    splits.add(world.split)
    byFamily.set(world.family, splits)
  }
  for (const [family, splits] of byFamily)
    if (splits.size > 1)
      issues.push(`world family ${family} crosses splits: ${[...splits].join(', ')}`)
  for (const lang of LANGUAGES)
    if (!worlds.some(w => w.language === lang)) issues.push(`no world in language ${lang}`)
  for (const split of ['tuning', 'heldout', 'fresh'] as const)
    if (!worlds.some(w => w.split === split)) issues.push(`no world in split ${split}`)
  return [...issues, ...worlds.flatMap(worldIssues)]
}
