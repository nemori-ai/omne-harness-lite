import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { linesArgument, type ReadingConfig } from './config.ts'
import { guardsOf, testsIn, type Guard } from './guards.ts'
import { EXACT_BUILD, pqwScripts, slugOf } from './locations.ts'
import { needsCoverage, type ChangedMember, type Grouping } from './members.ts'
import type { Executor, Outcome } from './process.ts'

export type Tier = 'fast' | 'slow'

export const tiersOf = (full: boolean): readonly Tier[] => (full ? ['fast', 'slow'] : ['fast'])

export function buildArgs(names: readonly string[]): string[] {
  return [...EXACT_BUILD, '--output-logs=errors-only', ...names.map(name => `--filter=${name}...`)]
}

const OWN_SOURCES = ['--coverage.include=src/**', '--coverage.include=dist/**/*.js']

/** The sources of another member, and its build, which the source maps lead back to them. */
const sourcesOf = (member: string) => [
  '--coverage.allowExternal',
  `--coverage.include=**/${member}/src/**`,
  `--coverage.include=**/${member}/dist/**/*.js`,
]

export function coverageArgs(
  tier: Tier,
  reportsDirectory: string,
  workers: number,
  sources: readonly string[] = OWN_SOURCES,
): string[] {
  return [
    'exec',
    'vitest',
    'run',
    '--mode',
    tier,
    '--exclude=**/*.legacy/**',
    '--coverage.enabled',
    '--coverage.provider=v8',
    '--coverage.reporter=lcovonly',
    ...sources,
    '--coverage.reportOnFailure',
    `--coverage.reportsDirectory=${reportsDirectory}`,
    '--typecheck.enabled=false',
    '--testTimeout=120000',
    '--hookTimeout=120000',
    `--maxWorkers=${workers}`,
  ]
}

type LcovRecord = Readonly<{ file: string | null; ran: boolean; text: string }>

function recordsOf(report: string): LcovRecord[] {
  return report
    .split(/(?<=^end_of_record\n)/mu)
    .filter(text => text !== '')
    .map(text => ({
      file: /^SF:(.*)$/mu.exec(text)?.[1] ?? null,
      ran: /^DA:\d+,[1-9]/mu.test(text),
      text,
    }))
}

// A tier's record of a file it never ran only adds branches nobody can hit: it stays out when
// another tier ran the file; a file no tier ran keeps its first record. See SPEC.md.
export function ranRecords(reports: readonly string[]): string[] {
  const tiers = reports.map(recordsOf)
  const ran = new Set(tiers.flatMap(tier => tier.filter(item => item.ran).map(item => item.file)))
  const kept = new Set<string | null>()
  return tiers.map(tier =>
    tier
      .filter(item => {
        if (item.ran || item.file === null) return true
        if (ran.has(item.file) || kept.has(item.file)) return false
        kept.add(item.file)
        return true
      })
      .map(item => item.text)
      .join(''),
  )
}

/** The records of the guarded files, named as the member that holds them names them. */
export function guardedRecords(report: string, guard: Guard, member: string): string {
  return recordsOf(report)
    .flatMap(({ file, text }) => {
      const path = file === null ? '' : posix.join(guard.member, file)
      return guard.files.includes(path)
        ? [text.replace(/^SF:.*$/mu, `SF:${path.slice(member.length + 1)}`)]
        : []
    })
    .join('')
}

/** Writes beside each report the records of the files its tier ran, and answers those paths. */
function writeRanRecords(lcovs: readonly string[]): string[] {
  const ran = ranRecords(lcovs.map(path => readFileSync(path, 'utf8')))
  return lcovs.map((path, at) => {
    const own = join(dirname(path), 'lcov.ran.info')
    writeFileSync(own, ran[at] ?? '')
    return own
  })
}

export interface MetricsCall {
  readonly root: string
  readonly base: string
  readonly lcovs: readonly string[]
  readonly scopes: readonly string[]
  readonly config: ReadingConfig
  readonly json: string
}

export function metricsArgs(call: MetricsCall): string[] {
  return [
    join(pqwScripts(call.root), 'metrics.mjs'),
    '--repo',
    call.root,
    '--base',
    call.base,
    ...(call.lcovs.length === 0 ? [] : ['--lcov', call.lcovs.join(',')]),
    '--scope',
    call.scopes.join(','),
    '--cc',
    linesArgument(call.config.cyclomatic),
    '--crap',
    linesArgument(call.config.crap),
    '--assert-pattern',
    call.config.assertPattern,
    '--json',
    call.json,
  ]
}

export interface PqwFunction {
  readonly name: string
  readonly path: string
  readonly startLine: number
  readonly cyclomatic: number
  readonly crap: number | null
  readonly worse: boolean
  readonly trend?: string
  readonly band?: string
}

export interface PqwMetrics {
  readonly functions: readonly PqwFunction[]
  readonly uncovered: readonly { readonly path: string; readonly reason: string }[]
  readonly testsWithoutAssertions: readonly unknown[]
  readonly warnings?: readonly string[]
  readonly summary: { readonly overLineNotWorse?: number }
}

export interface MemberReading {
  readonly member: string
  readonly json: string
  readonly failedTiers: readonly string[]
  readonly untested: boolean
  readonly result?: PqwMetrics
  readonly error?: string
}

export interface MetricsContext {
  readonly root: string
  readonly base: string
  readonly head: string
  readonly dirty: boolean
  readonly full: boolean
  readonly config: ReadingConfig
  readonly outDir: string
  readonly workers: number
  readonly guards: readonly Guard[]
  readonly exec: Executor
}

const tail = (outcome: Outcome) =>
  (outcome.stderr.trim() || outcome.stdout.trim()).split('\n').slice(-3).join(' ⏎ ')

function writeLog(path: string, outcome: Outcome) {
  writeFileSync(
    path,
    `${outcome.stdout}${outcome.stderr === '' ? '' : `\n--- stderr ---\n${outcome.stderr}`}`,
  )
}

export async function measureMember(
  member: ChangedMember,
  context: MetricsContext,
): Promise<MemberReading> {
  const slug = slugOf(member.path)
  const dir = join(context.outDir, slug)
  mkdirSync(dir, { recursive: true })
  const lcovs: string[] = []
  const failedTiers: string[] = []
  const cover = async (
    label: string,
    slot: string,
    cwd: string,
    args: (to: string) => string[],
  ) => {
    const reports = join(dir, slot)
    const outcome = await context.exec({
      command: 'pnpm',
      args: args(reports),
      cwd: join(context.root, cwd),
    })
    writeLog(join(dir, `${slot}.vitest.log`), outcome)
    if (outcome.code !== 0) failedTiers.push(`${label} 退出 ${outcome.code ?? '信号'}`)
    const lcov = join(reports, 'lcov.info')
    if (!existsSync(lcov)) {
      failedTiers.push(`${label} 没有写出 lcov`)
      return undefined
    }
    lcovs.push(lcov)
    return lcov
  }
  if (needsCoverage(member))
    for (const tier of tiersOf(context.full))
      await cover(tier, tier, member.path, to => coverageArgs(tier, to, context.workers))
  for (const [at, guard] of guardsOf(context.guards, member).entries()) {
    const lcov = await cover(
      `守护用例 ${guard.member} ${guard.tier}`,
      `guard-${String(at)}`,
      guard.member,
      to => [
        ...coverageArgs(guard.tier, to, context.workers, sourcesOf(member.path)),
        ...testsIn(guard),
      ],
    )
    if (lcov !== undefined)
      writeFileSync(lcov, guardedRecords(readFileSync(lcov, 'utf8'), guard, member.path))
  }
  const given = writeRanRecords(lcovs)
  const json = join(context.outDir, `${slug}.metrics.json`)
  const outcome = await context.exec({
    command: process.execPath,
    args: metricsArgs({
      root: context.root,
      base: context.base,
      lcovs: given,
      scopes: member.scopes,
      config: context.config,
      json,
    }),
    cwd: context.root,
  })
  writeLog(join(dir, 'metrics.log'), outcome)
  const reading = { member: member.path, json, failedTiers, untested: !member.testable }
  if (outcome.code !== 0 || !existsSync(json))
    return { ...reading, error: `metrics.mjs 退出 ${outcome.code ?? '信号'}：${tail(outcome)}` }
  return { ...reading, result: JSON.parse(readFileSync(json, 'utf8')) as PqwMetrics }
}

export const SUMMARY_LIMIT = 12

export const METRICS_LIMITS: readonly string[] = [
  '依赖方向、环与新增边不在本读数，看 pnpm run lint:deps',
]

const short = (sha: string) => sha.slice(0, 9)
const crapText = (crap: number | null) => (crap === null ? '无覆盖' : crap.toFixed(1))

type SummaryContext = Pick<MetricsContext, 'base' | 'head' | 'dirty' | 'full' | 'config'>

function scopeLines(
  grouping: Grouping,
  context: SummaryContext,
  functions: readonly PqwFunction[],
): string[] {
  const { warn, alert } = context.config.cyclomatic
  const sameSource = grouping.members.filter(member => member.testable && !needsCoverage(member))
  const skipped =
    sameSource.length === 0
      ? ''
      : `（没改源码、没跑覆盖率：${sameSource.map(member => member.path).join('、')}）`
  return [
    `结构读数 ${short(context.head)}${context.dirty ? '（工作树不干净）' : ''} · 基线 ${short(context.base)} · ${context.full ? '快慢两层' : '快层'} · 圈复杂度与 CRAP 线 warn ${warn}／alert ${alert}`,
    `范围：改动成员 ${grouping.members.length} 个${skipped}、改动函数 ${functions.length} 个${grouping.outside.length === 0 ? '' : `；成员外改动 ${grouping.outside.length} 个文件，只量复杂度`}`,
  ]
}

function worseLines(results: readonly PqwMetrics[], functions: readonly PqwFunction[]): string[] {
  const worse = functions.filter(f => f.worse)
  return [
    `变差 ${worse.length} 个（逐条交代）；过线没变差 ${results.reduce((n, r) => n + (r.summary.overLineNotWorse ?? 0), 0)} 个；拿不准的基线 ${functions.filter(f => f.trend === 'unsure').length} 个`,
    ...worse
      .slice(0, 3)
      .map(
        f =>
          `! ${f.name} ${f.path}:${f.startLine} 圈复杂度 ${f.cyclomatic} CRAP ${crapText(f.crap)}`,
      ),
    ...(worse.length > 3 ? [`另有 ${worse.length - 3} 个变差，见各成员 JSON`] : []),
  ]
}

function countsLine(results: readonly PqwMetrics[]): string {
  return `无断言用例 ${results.reduce((n, r) => n + r.testsWithoutAssertions.length, 0)} 个；未覆盖的改动文件 ${results.reduce((n, r) => n + r.uncovered.length, 0)} 个；覆盖率警告 ${results.reduce((n, r) => n + (r.warnings?.length ?? 0), 0)} 条`
}

function problemLines(readings: readonly MemberReading[]): string[] {
  const failedTests = readings.filter(r => r.failedTiers.length > 0)
  const failedReadings = readings.filter(r => r.error !== undefined)
  const untested = readings.filter(r => r.untested)
  return [
    ...(failedTests.length === 0
      ? []
      : [
          `覆盖率那趟有问题：${failedTests.map(r => `${r.member}（${r.failedTiers.join('，')}）`).join('、')}`,
        ]),
    ...(untested.length === 0
      ? []
      : [`没有 test 脚本、CRAP 记无覆盖：${untested.map(r => r.member).join('、')}`]),
    ...(failedReadings.length === 0
      ? []
      : [`读数失败：${failedReadings.map(r => `${r.member}（${r.error}）`).join('；')}`]),
  ]
}

export function metricsSummary(
  readings: readonly MemberReading[],
  grouping: Grouping,
  context: SummaryContext,
): string[] {
  const results = readings.flatMap(reading =>
    reading.result === undefined ? [] : [reading.result],
  )
  const functions = results.flatMap(result => result.functions)
  return [
    ...scopeLines(grouping, context, functions),
    ...worseLines(results, functions),
    countsLine(results),
    ...problemLines(readings),
    `限制：${METRICS_LIMITS.join('；')}`,
  ]
}
