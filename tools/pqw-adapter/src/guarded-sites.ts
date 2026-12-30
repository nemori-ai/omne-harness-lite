import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkspaceMember } from '@omne-harness/repo-toolchain/core/workspace'
import { guardsOf, testsIn, type Guard } from './guards.ts'
import { slugOf } from './locations.ts'
import type { ChangedMember } from './members.ts'
import type { MemberMutation, MutationContext, PqwMutation } from './mutation.ts'
import type { Outcome } from './process.ts'
import { copiedMembers, layOut } from './sandbox.ts'

type Site = NonNullable<PqwMutation['sites']>[number]
type Verdict = 'killed' | 'survived' | 'typed'
interface Judged {
  readonly verdict: Verdict
  readonly reason: string
}

export interface GuardedRun {
  readonly guards: readonly Guard[]
  readonly members: readonly WorkspaceMember[]
  readonly cpus: number
}

/** A run may take this many times what it took unbroken, and a minute more for a busy machine. */
const DEFAULT_FACTOR = 4
const ALLOWANCE_MS = 60_000
const WORKERS = 2
const MOST_LANES = 4

/** The sandbox is not an installation: pnpm must not check it against the lockfile it links to. */
const PNPM = ['--config.verifyDepsBeforeRun=false']

const isOpen = (site: Site) => site.verdict === 'survived' || site.verdict === 'uncovered'
const passed = (outcome: Outcome) => outcome.code === 0

interface Lane {
  build(): Promise<Outcome>
  test(guard: Guard, timeoutMs?: number): Promise<Outcome>
  /** Runs with the file broken in this sandbox, and puts its bytes back whatever happens. */
  broken<T>(site: Site, run: () => Promise<T>): Promise<T>
}

function laneAt(sandbox: string, member: string, exec: MutationContext['exec']): Lane {
  return {
    build: () =>
      exec({ command: 'pnpm', args: [...PNPM, 'run', 'build'], cwd: join(sandbox, member) }),
    test: (guard, timeoutMs) =>
      exec({
        command: 'pnpm',
        args: [
          ...PNPM,
          'exec',
          'vitest',
          'run',
          '--mode',
          guard.tier,
          '--bail=1',
          '--typecheck.enabled=false',
          `--maxWorkers=${String(WORKERS)}`,
          ...testsIn(guard),
        ],
        cwd: join(sandbox, guard.member),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      }),
    async broken(site, run) {
      const path = join(sandbox, site.file)
      const original = readFileSync(path, 'utf8')
      writeFileSync(path, original.slice(0, site.start) + site.mutant + original.slice(site.end))
      try {
        return await run()
      } finally {
        writeFileSync(path, original)
      }
    },
  }
}

/** The guards pass on the unbroken copy; answers how long each may take, or what did not pass. */
async function baseline(
  lane: Lane,
  guards: readonly Guard[],
  factor: number,
): Promise<ReadonlyMap<Guard, number> | string> {
  if (!passed(await lane.build())) return '沙箱里没改坏时就构建不过'
  const limits = new Map<Guard, number>()
  for (const guard of guards) {
    const started = Date.now()
    if (!passed(await lane.test(guard))) return `${guard.member} 的守护用例没改坏时就没通过`
    limits.set(guard, factor * (Date.now() - started) + ALLOWANCE_MS)
  }
  return limits
}

async function judge(lane: Lane, limits: ReadonlyMap<Guard, number>, site: Site): Promise<Judged> {
  return lane.broken(site, async () => {
    if (!passed(await lane.build())) return { verdict: 'typed', reason: '被类型拦下' }
    for (const [guard, limit] of limits) {
      if (!guard.files.includes(site.file)) continue
      const outcome = await lane.test(guard, limit)
      if (outcome.timedOut === true) return { verdict: 'killed', reason: '守护用例超时' }
      if (!passed(outcome)) return { verdict: 'killed', reason: '守护用例' }
    }
    return { verdict: 'survived', reason: '守护用例也没拦住' }
  })
}

function merged(result: PqwMutation, judged: ReadonlyMap<Site, Judged>): PqwMutation {
  const sites = (result.sites ?? []).map(site => ({ ...site, ...judged.get(site) }))
  const count = (verdict: string) => sites.filter(site => site.verdict === verdict).length
  const [killed, survived, typed] = [count('killed'), count('survived'), count('typed')]
  return {
    ...result,
    sites,
    survivors: sites.filter(site => site.verdict === 'survived'),
    summary: {
      ...result.summary,
      killed,
      survived,
      typed,
      uncovered: count('uncovered'),
      score: killed + survived === 0 ? null : killed / (killed + survived),
      valid: killed + survived + typed > 0,
      invalidReason: killed + survived + typed > 0 ? null : (result.summary.invalidReason ?? null),
    },
  }
}

/** Every site uncovered is no measurement for pqw; it is just the case the guards are for. */
const measured = ({ summary, sites = [] }: PqwMutation) =>
  summary.valid === true || sites.every(site => site.verdict === 'uncovered')

/** Lays out one sandbox per lane, runs in them, and leaves none behind. */
async function inLanes<T>(
  sandboxes: readonly string[],
  open: (sandbox: string) => Lane,
  run: (first: Lane, all: readonly Lane[]) => Promise<T>,
): Promise<T> {
  try {
    const [first, ...rest] = sandboxes.map(open)
    if (first === undefined) throw new Error('a recheck runs in at least one sandbox')
    return await run(first, [first, ...rest])
  } finally {
    for (const sandbox of sandboxes) rmSync(sandbox, { recursive: true, force: true })
  }
}

/** The verdict of the guards on each site, or why there is none. */
async function judgeAll(
  open: readonly Site[],
  guards: readonly Guard[],
  member: ChangedMember,
  context: MutationContext,
  run: GuardedRun,
): Promise<ReadonlyMap<Site, Judged> | string> {
  const copies = [
    ...new Set(guards.flatMap(guard => copiedMembers(member.path, guard.member, run.members))),
  ]
  const laneCount = Math.max(1, Math.min(open.length, MOST_LANES, Math.floor(run.cpus / WORKERS)))
  const directory = join(realpathSync(context.outDir), 'guards')
  const sandboxes = Array.from({ length: laneCount }, (_, at) =>
    join(directory, `${slugOf(member.path)}-${String(at)}`),
  )
  const laidOut = (sandbox: string) => {
    layOut(context.root, sandbox, copies)
    return laneAt(sandbox, member.path, context.exec)
  }
  return inLanes(sandboxes, laidOut, async (first, lanes) => {
    const factor = Number(context.stryker.timeoutFactor ?? DEFAULT_FACTOR)
    const limits = await baseline(first, guards, factor)
    if (typeof limits === 'string') return limits
    const judged = new Map<Site, Judged>()
    const waiting = open.values()
    await Promise.all(
      lanes.map(async lane => {
        for (const site of waiting) judged.set(site, await judge(lane, limits, site))
      }),
    )
    return judged
  })
}

/**
 * Judges again, by the guards of its file, each site the member's own fast tier left alive or never
 * reached: one at a time in a sandbox, break the source, build the member, run the named tests.
 */
export async function recheckGuarded(
  mutation: MemberMutation,
  member: ChangedMember,
  context: MutationContext,
  run: GuardedRun,
): Promise<MemberMutation> {
  const { result } = mutation
  if (result === undefined || !measured(result)) return mutation
  const own = guardsOf(run.guards, member)
  const open = (result.sites ?? []).filter(
    site => isOpen(site) && own.some(guard => guard.files.includes(site.file)),
  )
  if (open.length === 0) return mutation
  const guards = own.filter(guard => open.some(site => guard.files.includes(site.file)))
  const judged = await judgeAll(open, guards, member, context, run)
  if (typeof judged === 'string') return { ...mutation, error: judged }
  const whole = merged(result, judged)
  writeFileSync(mutation.json, `${JSON.stringify(whole, null, 2)}\n`)
  return { ...mutation, result: whole, rechecked: { sites: open.length, guards } }
}
