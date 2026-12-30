import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ReadingConfig } from './config.ts'
import { recheckGuarded } from './guarded-sites.ts'
import { guardsOf, parseGuards, type Guard } from './guards.ts'
import { groupByMember, needsCoverage, type ChangedMember } from './members.ts'
import { buildArgs, measureMember, metricsSummary, type MemberReading } from './metrics.ts'
import {
  DEFAULT_MAX_LINES,
  mutateAll,
  mutateMember,
  mutationExitCode,
  mutationLines,
  planLines,
  rangeLines,
  unmeasurable,
  unusableTests,
  upstreamBuildArgs,
  type MemberMutation,
  type MutationContext,
} from './mutation.ts'
import { parseOptions, UsageError, type Options } from './options.ts'
import type { Executor } from './process.ts'
import type { Repo } from './repo.ts'
import { classify, publicEntriesOf, riskLines, toolchainPathspecs } from './risk.ts'

export interface Deps {
  readonly repo: Repo
  readonly exec: Executor
  readonly print: (line: string) => void
  readonly scratch: string
  readonly cpus: number
  readonly config: () => ReadingConfig
}

const USAGE = 2

export function cpusFor(env: Readonly<Record<string, string | undefined>>, cores: number): number {
  const tokens = env['OMNE_WORKER_BUDGET']
  return tokens !== undefined && /^[1-9]\d*$/u.test(tokens) ? Number(tokens) : cores
}

function requireBase(options: Options): string {
  if (options.base === undefined) throw new UsageError('要给 --base <起点>')
  return options.base
}

function guardsNamed({ repo }: Deps, path: string | undefined): Guard[] {
  if (path === undefined) return []
  if (!repo.hasFile(path))
    throw new UsageError(`--guards 用不了，路径从仓库根写：${path}（不是仓库里的一份文件）`)
  return parseGuards(path, repo.read(path) ?? '', {
    hasFile: repo.hasFile,
    members: repo.members(),
  })
}

/** The packages whose tests guard these members: their builds are loaded beside the changed ones. */
const guardNames = (
  { repo }: Deps,
  guards: readonly Guard[],
  members: readonly ChangedMember[],
): string[] => {
  const paths = new Set(members.flatMap(member => guardsOf(guards, member)).map(g => g.member))
  return repo.members().flatMap(member => (paths.has(member.path) ? [member.name] : []))
}

function outDirOf(
  deps: Deps,
  options: Options,
  head: string,
  dirty: boolean,
  kind: string,
): string {
  const dir = resolve(
    deps.repo.root,
    options.out ??
      join(deps.scratch, 'omne-closeout', `${head.slice(0, 9)}${dirty ? '-dirty' : ''}`, kind),
  )
  mkdirSync(dir, { recursive: true })
  return dir
}

async function build(deps: Deps, args: string[]): Promise<boolean> {
  const outcome = await deps.exec({ command: 'pnpm', args, cwd: deps.repo.root })
  if (outcome.code === 0) return true
  deps.print(`构建失败（pnpm ${args.join(' ')} 退出 ${outcome.code ?? '信号'}）：`)
  deps.print((outcome.stderr.trim() || outcome.stdout.trim()).split('\n').slice(-10).join('\n'))
  return false
}

const OUTSIDE = '成员外'

export async function closeoutMetrics(argv: readonly string[], deps: Deps): Promise<number> {
  const options = parseOptions(argv, [
    '--base',
    '--scope',
    '--full',
    '--out',
    '--workers',
    '--guards',
  ])
  const { repo } = deps
  const base = repo.mergeBase(requireBase(options))
  const head = repo.head()
  const dirty = repo.dirty()
  const grouping = groupByMember(repo.changedFiles(base), repo.members(), options.scopes)
  const config = deps.config()
  const guards = guardsNamed(deps, options.guards)
  const outDir = outDirOf(deps, options, head, dirty, 'metrics')
  const names = [
    ...new Set([
      ...grouping.members.filter(needsCoverage).map(member => member.name),
      ...guardNames(deps, guards, grouping.members),
    ]),
  ]
  if (names.length > 0 && !(await build(deps, buildArgs(names)))) return 1
  const context = {
    root: repo.root,
    base,
    head,
    dirty,
    full: options.full,
    config,
    outDir,
    guards,
    workers: options.workers ?? Math.max(1, Math.floor(deps.cpus / 2)),
    exec: deps.exec,
  }
  const readings: MemberReading[] = []
  for (const member of grouping.members) readings.push(await measureMember(member, context))
  if (grouping.outside.length > 0)
    readings.push(
      await measureMember(
        {
          path: OUTSIDE,
          name: OUTSIDE,
          testable: false,
          files: grouping.outside,
          scopes: grouping.outside,
        },
        context,
      ),
    )
  const summary = metricsSummary(readings, grouping, context)
  writeFileSync(join(outDir, 'summary.md'), `${summary.join('\n')}\n`)
  for (const line of summary) deps.print(line)
  deps.print('')
  deps.print(`每成员读数 JSON（摘要在 ${join(outDir, 'summary.md')}）：`)
  for (const reading of readings) deps.print(`- ${reading.member}：${reading.json}`)
  return readings.some(reading => reading.error !== undefined) ? 1 : 0
}

interface MutationRange {
  readonly members: readonly ChangedMember[]
  readonly plans: readonly MemberMutation[]
  readonly plan: ReturnType<typeof planLines>
  readonly lineCount: (path: string) => number
  readonly context: MutationContext
  readonly guards: readonly Guard[]
}

async function listRange(deps: Deps, options: Options, base: string): Promise<MutationRange> {
  const { repo } = deps
  const head = repo.head()
  const changed = repo.changedFiles(base)
  const scopes = options.scopes.length === 0 ? [] : [...options.scopes, ...options.files]
  const grouping = groupByMember(
    [...new Set([...changed, ...options.files])],
    repo.members(),
    scopes,
  )
  const members = grouping.members.filter(member => member.testable)
  const guards = guardsNamed(deps, options.guards)
  const unusable = unusableTests(options.tests, members, repo.hasFile)
  if (unusable.length > 0)
    throw new UsageError(`--tests 用不了，路径从仓库根写：${unusable.join('、')}`)
  const outDir = outDirOf(deps, options, head, repo.dirty(), 'mutation')
  const context: MutationContext = {
    root: repo.root,
    base,
    files: options.files,
    tests: options.tests,
    outDir,
    exec: deps.exec,
    stryker: options,
  }
  const untestable = grouping.members.filter(member => !member.testable)
  if (untestable.length > 0)
    deps.print(`没有 test 脚本、不变异：${untestable.map(member => member.path).join('、')}`)
  const plans: MemberMutation[] = []
  for (const member of members) plans.push(await mutateMember(member, context, { planOnly: true }))
  const lineCount = (path: string) => (repo.read(path) ?? '').split('\n').length
  const plan = planLines(plans, lineCount, options.maxLines ?? DEFAULT_MAX_LINES)
  deps.print(`差分变异范围：基线 ${base.slice(0, 9)} 到工作树；只跑快层`)
  if (options.tests.length > 0)
    deps.print(
      `点名用例 ${String(options.tests.length)} 份：被点到的成员只跑它们，只被别的用例守着的变异体会记成存活或无覆盖`,
    )
  if (guards.length > 0)
    deps.print('守护计划：点到的文件里，自己的快层没杀死的位点再由计划里的用例重判')
  for (const line of plan.lines) deps.print(line)
  return { members, plans, plan, lineCount, context, guards }
}

async function runMutation(deps: Deps, range: MutationRange): Promise<number> {
  const { members, plans, lineCount, context, guards } = range
  const sized = members.map((member, index) => ({
    member,
    lines: rangeLines(plans[index]?.result?.mutate ?? [], lineCount),
  }))
  const empty = sized.filter(entry => entry.lines === 0)
  if (empty.length > 0)
    deps.print(`范围为空、不变异：${empty.map(entry => entry.member.path).join('、')}`)
  const withCode = sized.filter(entry => entry.lines > 0)
  if (withCode.length === 0) return 0
  const refused = withCode.flatMap(entry => unmeasurable(entry.member) ?? [])
  const planned = withCode.filter(entry => unmeasurable(entry.member) === undefined)
  const names = planned.map(entry => entry.member.name)
  if (names.length > 0 && !(await build(deps, upstreamBuildArgs(names)))) return 1
  const own = await mutateAll(planned, context, deps.cpus)
  const guarding = guardNames(
    deps,
    guards,
    planned.map(entry => entry.member),
  )
  if (guarding.length > 0 && !(await build(deps, buildArgs(guarding)))) return 1
  const results = [...refused]
  for (const [at, { member }] of planned.entries())
    results.push(
      await recheckGuarded(own[at]!, member, context, {
        guards,
        members: deps.repo.members(),
        cpus: deps.cpus,
      }),
    )
  for (const line of mutationLines(results)) deps.print(line)
  return mutationExitCode(results)
}

export async function closeoutMutation(argv: readonly string[], deps: Deps): Promise<number> {
  const options = parseOptions(argv, [
    '--base',
    '--scope',
    '--files',
    '--tests',
    '--guards',
    '--plan-only',
    '--max-lines',
    '--out',
    '--timeout',
    '--timeout-factor',
    '--recheck',
    '--recheck-limit',
  ])
  const base = deps.repo.mergeBase(requireBase(options))
  const range = await listRange(deps, options, base)
  if (range.plans.some(p => p.result === undefined)) return 1
  if (range.plan.over) return USAGE
  if (options.planOnly || range.members.length === 0) return 0
  return runMutation(deps, range)
}

const TOOLCHAIN_LIST = 'gate/toolchain-paths.txt'
const TOOLCHAIN_REFS = ['origin/github-gate', 'github-gate']

export async function risk(argv: readonly string[], deps: Deps): Promise<number> {
  const options = parseOptions(argv, ['--base'])
  const { repo } = deps
  const base = repo.mergeBase(requireBase(options))
  const changed = repo.changedFiles(base)
  const list = TOOLCHAIN_REFS.map(ref => repo.show(ref, TOOLCHAIN_LIST)).find(
    text => text !== undefined,
  )
  const toolchain = list === undefined ? [] : repo.changedMatching(base, toolchainPathspecs(list))
  const publicEntries = new Set(
    repo.members().flatMap(member => {
      const text = repo.read(`${member.path}/package.json`)
      return text === undefined ? [] : publicEntriesOf(member.path, JSON.parse(text))
    }),
  )
  const missing =
    list === undefined
      ? `工具链路径（${TOOLCHAIN_REFS.join(' 与 ')} 上都没有 ${TOOLCHAIN_LIST}，先 git fetch）`
      : undefined
  const lines = riskLines(classify({ changed, toolchain, publicEntries }), {
    base,
    changed: changed.length,
    ...(missing === undefined ? {} : { missing }),
  })
  for (const line of lines) deps.print(line)
  return missing === undefined ? 0 : 1
}

export async function runCommand(
  command: (argv: readonly string[], deps: Deps) => Promise<number>,
  argv: readonly string[],
  deps: Deps,
): Promise<number> {
  try {
    return await command(argv, deps)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    deps.print(error.message)
    return USAGE
  }
}

export const COMMANDS = { metrics: closeoutMetrics, mutation: closeoutMutation, risk }

export function isCommandName(name: string | undefined): name is keyof typeof COMMANDS {
  return name !== undefined && Object.hasOwn(COMMANDS, name)
}

export function usageExitCode(name: string | undefined): 0 | 2 {
  return name === '--help' ? 0 : 2
}
