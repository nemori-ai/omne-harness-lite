import { expect, it } from 'vitest'
import { FAST_VITEST_CONFIG } from '../src/locations.ts'
import type { Executor } from '../src/process.ts'
import {
  invalid,
  mutateAll,
  mutateMember,
  mutationArgs,
  mutationExitCode,
  mutationLines,
  planLines,
  rangeLines,
  upstreamBuildArgs,
  workersFor,
  type MemberMutation,
} from '../src/mutation.ts'
import {
  changedMember,
  NO_STRYKER_OPTIONS,
  recorder,
  scratch,
  valueOf,
  writeJson,
} from './support.ts'

it('calls mutation.mjs per member with the omne build, Stryker modules and fast-tier config', () => {
  const args = mutationArgs({
    root: '/repo',
    member: 'tools/t',
    base: 'b',
    scopes: ['tools/t/src/a.ts'],
    files: ['tools/t/src/judge.ts'],
    json: '/o/t.json',
    planOnly: true,
    workers: 3,
    stryker: NO_STRYKER_OPTIONS,
  })
  expect(args[0]).toBe(
    '/repo/.meta_harness/agents/vendor/pqw-skills/skills/slice-closeout/scripts/mutation.mjs',
  )
  expect(valueOf(args, '--project')).toBe('tools/t')
  expect(valueOf(args, '--scope')).toBe('tools/t/src/a.ts')
  expect(valueOf(args, '--files')).toBe('tools/t/src/judge.ts')
  expect(valueOf(args, '--build-command')).toBe('pnpm run build')
  expect(valueOf(args, '--stryker-modules')).toBe('/repo/tools/pqw-adapter/node_modules')
  expect(valueOf(args, '--vitest-config')).toBe(FAST_VITEST_CONFIG)
  expect(args).not.toContain('--whole-units')
  expect(valueOf(args, '--workers')).toBe('3')
  expect(args).not.toContain('--other-heavy-tasks')
  expect(args.at(-1)).toBe('--plan-only')
  const real = mutationArgs({
    root: '/r',
    member: 'm',
    base: 'b',
    scopes: ['m/'],
    files: [],
    json: 'j',
    planOnly: false,
    stryker: NO_STRYKER_OPTIONS,
  })
  expect(real).not.toContain('--plan-only')
  expect(real).not.toContain('--files')
  expect(real).not.toContain('--workers')
})

it('builds only the upstream of each member, since pqw builds the instrumented member in the sandbox', () => {
  expect(upstreamBuildArgs(['@omne-harness/a'])).toEqual([
    'exec',
    'node',
    'scripts/turbo-exact.mjs',
    'run',
    'build',
    '--output-logs=errors-only',
    '--filter=@omne-harness/a^...',
  ])
})

it('counts mutate lines from ranges and whole pinned files', () => {
  expect(rangeLines(['a.ts:3-5', 'b.ts:10-10', 'c.ts'], path => (path === 'c.ts' ? 40 : 0))).toBe(
    44,
  )
})

const plan = (member: string, mutate: string[]): MemberMutation => ({
  member,
  json: 'j',
  result: { mutate, summary: { valid: null } },
})

it('refuses a plan whose total is over the limit and accepts one at the limit', () => {
  const plans = [plan('a', ['a/x.ts:1-300']), plan('b', ['b/y.ts:1-300'])]
  expect(planLines(plans, () => 0, 600)).toMatchObject({ total: 600, over: false })
  const refused = planLines(plans, () => 0, 599)
  expect(refused.over).toBe(true)
  expect(refused.lines.at(-1)).toContain('拒绝运行')
  expect(refused.lines).toContain('  a/x.ts:1-300')
})

it('reads the JSON back after exit 1 and treats other exits as a failed call', async () => {
  const out = scratch()
  const pqw = { mutate: [], summary: { valid: false, invalidReason: '沙箱预检没通过' } }
  const one = recorder(command => {
    writeJson(valueOf(command.args, '--json') ?? '', pqw)
    return { code: 1 }
  })
  const context = (exec: typeof one.exec) => ({
    root: '/repo',
    base: 'b',
    files: ['tools/t/src/j.ts', 'tools/u/src/k.ts'],
    tests: [],
    outDir: out,
    exec,
    stryker: { recheck: false, timeoutFactor: '6' },
  })
  const result = await mutateMember(changedMember('tools/t'), context(one.exec), {
    planOnly: false,
  })
  expect(result.result).toEqual(pqw)
  expect(valueOf(one.calls[0]?.args ?? [], '--files')).toBe('tools/t/src/j.ts')
  expect(valueOf(one.calls[0]?.args ?? [], '--timeout-factor')).toBe('6')
  expect(invalid(result)).toBe(true)
  const two = recorder(() => ({ code: 2, stderr: '找不到 Stryker' }))
  const failed = await mutateMember(changedMember('tools/v'), context(two.exec), {
    planOnly: true,
  })
  expect(failed.error).toBe('mutation.mjs 退出 2：找不到 Stryker')
})

function gated() {
  const started: { member: string; workers: number }[] = []
  const release = new Map<string, () => void>()
  let running = 0
  let peak = 0
  const exec: Executor = command =>
    new Promise(resolve => {
      const member = valueOf(command.args, '--project') ?? ''
      const workers = Number(valueOf(command.args, '--workers'))
      started.push({ member, workers })
      running += workers
      peak = Math.max(peak, running)
      release.set(member, () => {
        running -= workers
        writeJson(valueOf(command.args, '--json') ?? '', { mutate: [], summary: { valid: true } })
        resolve({ code: 0, stdout: '', stderr: '' })
      })
    })
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))
  const finish = async (member: string) => {
    release.get(member)?.()
    await settle()
  }
  return { exec, started, finish, settle, peak: () => peak }
}

const context = (exec: Executor) => ({
  root: '/repo',
  base: 'b',
  files: [],
  tests: [],
  outDir: scratch(),
  exec,
  stryker: NO_STRYKER_OPTIONS,
})
const sized = (lines: Record<string, number>) =>
  Object.entries(lines).map(([path, count]) => ({ member: changedMember(path), lines: count }))

it('starts the largest range first with the largest share of the CPUs, never more processes than CPUs', async () => {
  const fake = gated()
  const all = mutateAll(sized({ a: 10, b: 300, c: 50, d: 40 }), context(fake.exec), 8)
  await fake.settle()
  expect(fake.started).toEqual([
    { member: 'b', workers: 6 },
    { member: 'c', workers: 1 },
    { member: 'd', workers: 1 },
  ])
  await fake.finish('c')
  expect(fake.started.at(-1)).toEqual({ member: 'a', workers: 1 })
  for (const member of ['a', 'b', 'd']) await fake.finish(member)
  expect(fake.peak()).toBe(8)
  expect((await all).map(result => result.member)).toEqual(['a', 'b', 'c', 'd'])
})

it('hands the processes of a finished member to the next one at once, and the last one takes all that are free', async () => {
  const fake = gated()
  const all = mutateAll(sized({ a: 100, b: 100, c: 100, d: 100, e: 100 }), context(fake.exec), 4)
  await fake.settle()
  expect(fake.started.map(s => s.member)).toEqual(['a', 'b', 'c', 'd'])
  await fake.finish('a')
  expect(fake.started.at(-1)).toEqual({ member: 'e', workers: 1 })
  for (const member of ['b', 'c', 'd', 'e']) await fake.finish(member)
  expect(fake.peak()).toBe(4)
  expect(await all).toHaveLength(5)
  const last = gated()
  const three = mutateAll(sized({ a: 100, b: 100, c: 100 }), context(last.exec), 4)
  await last.settle()
  expect(last.started.map(s => s.workers)).toEqual([1, 1, 2])
  for (const member of ['a', 'b', 'c']) await last.finish(member)
  await three
})

it('splits CPUs by range share, at least one and at most the free ones', () => {
  expect(workersFor(300, 400, 8, 8)).toBe(6)
  expect(workersFor(10, 400, 8, 8)).toBe(1)
  expect(workersFor(100, 100, 8, 3)).toBe(3)
  expect(workersFor(0, 0, 8, 8)).toBe(1)
})

it('exits 1 only for an invalid measurement, not for survivors or a plan', () => {
  const survived: MemberMutation = {
    member: 'a',
    json: 'j',
    result: { mutate: [], summary: { valid: true, survived: 4 } },
  }
  const planned: MemberMutation = {
    member: 'b',
    json: 'j',
    result: { mutate: [], summary: { valid: null } },
  }
  const broken: MemberMutation = { member: 'c', json: 'j', error: 'x' }
  expect(mutationExitCode([survived, planned])).toBe(0)
  expect(mutationExitCode([survived, broken])).toBe(1)
  expect(
    mutationExitCode([
      { member: 'd', json: 'j', result: { mutate: [], summary: { valid: false } } },
    ]),
  ).toBe(1)
})

it('lists survivors, uncovered sites and unmutated segments, and ends with the limits', () => {
  const site = { file: 'm/src/a.ts', unit: 'f', line: 7, original: '<', mutant: '<=' }
  const lines = mutationLines([
    {
      member: 'm',
      json: '/o/m.json',
      result: {
        mutate: [],
        summary: { valid: true, killed: 3, survived: 1, uncovered: 1, notRun: 0, score: 0.75 },
        survivors: [site],
        sites: [{ ...site, line: 9, start: 0, end: 1, mutant: '', verdict: 'uncovered' }],
        unmutated: [
          { file: 'm/src/a.ts', lines: [20, 22], unit: 'g', reason: '引擎没有在这段生成变异体' },
        ],
      },
    },
    {
      member: 'n',
      json: '/o/n.json',
      result: { mutate: [], summary: { valid: false, invalidReason: '构建失败' } },
    },
  ])
  expect(lines).toEqual([
    'm：杀死 3、存活 1、无覆盖 1、未跑 0；分数 75%；JSON /o/m.json',
    '存活：',
    '- m/src/a.ts:7 f：`<` → `<=`',
    '无覆盖：',
    '- m/src/a.ts:9 f：`<` → `（删去）`',
    '没有变异体的段：',
    '- m/src/a.ts:20-22 g：引擎没有在这段生成变异体',
    'n：测量无效（构建失败），JSON /o/n.json',
    expect.stringMatching(/^限制：/),
  ])
})

it('ends with a limits line that names at least one limit', () => {
  expect(mutationLines([]).at(-1)).toMatch(/^限制：.+/u)
})

it('gives each member that cannot be measured one line, with the reason or a stand-in for it', () => {
  expect(
    mutationLines([
      { member: 'a', json: '/o/a.json', error: 'mutation.mjs 退出 1' },
      { member: 'b', json: '/o/b.json' },
      { member: 'c', json: '/o/c.json', result: { mutate: [], summary: { valid: false } } },
    ]),
  ).toEqual([
    'a：测量无效（mutation.mjs 退出 1）',
    'b：测量无效（没有结果）',
    'c：测量无效（原因未写），JSON /o/c.json',
    expect.stringMatching(/^限制：/),
  ])
})

it('writes no score, zero counts, no sections and no unit name when the result leaves them out', () => {
  expect(
    mutationLines([
      {
        member: 'm',
        json: '/o/m.json',
        result: {
          mutate: [],
          summary: { valid: true, score: null },
          unmutated: [{ file: 'm/src/a.ts', lines: [1, 2], reason: '空' }],
        },
      },
      { member: 'n', json: '/o/n.json', result: { mutate: [], summary: { valid: true } } },
    ]),
  ).toEqual([
    'm：杀死 0、存活 0、无覆盖 0、未跑 0；分数 无；JSON /o/m.json',
    '没有变异体的段：',
    '- m/src/a.ts:1-2：空',
    'n：杀死 0、存活 0、无覆盖 0、未跑 0；分数 无；JSON /o/n.json',
    expect.stringMatching(/^限制：/),
  ])
})

it('does not list sites whose verdict is not uncovered', () => {
  const site = { file: 'm/src/a.ts', unit: 'f', line: 7, original: '<', mutant: '<=' }
  const lines = mutationLines([
    {
      member: 'm',
      json: '/o/m.json',
      result: {
        mutate: [],
        summary: { valid: true, score: 1 },
        sites: [{ ...site, start: 0, end: 1, verdict: 'killed' }],
      },
    },
  ])
  expect(lines).toEqual([
    'm：杀死 0、存活 0、无覆盖 0、未跑 0；分数 100%；JSON /o/m.json',
    expect.stringMatching(/^限制：/),
  ])
})

it('hands mutation.mjs exactly the repo, member, base, joined scopes, build, Stryker modules and config, and only the options it was given', () => {
  const call = {
    root: '/repo',
    member: 'tools/t',
    base: 'b',
    scopes: ['tools/t/src/a.ts', 'tools/t/src/b.ts'],
    files: [],
    json: '/o/t.json',
    planOnly: false,
    stryker: NO_STRYKER_OPTIONS,
  }
  const script =
    '/repo/.meta_harness/agents/vendor/pqw-skills/skills/slice-closeout/scripts/mutation.mjs'
  expect(mutationArgs(call)).toEqual([
    script,
    '--repo',
    '/repo',
    '--project',
    'tools/t',
    '--base',
    'b',
    '--scope',
    'tools/t/src/a.ts,tools/t/src/b.ts',
    '--build-command',
    'pnpm run build',
    '--stryker-modules',
    '/repo/tools/pqw-adapter/node_modules',
    '--vitest-config',
    FAST_VITEST_CONFIG,
    '--json',
    '/o/t.json',
  ])
  expect(
    mutationArgs({ ...call, files: ['x.ts', 'y.ts'], workers: 2, planOnly: true }).slice(9, 11),
  ).toEqual(['--files', 'x.ts,y.ts'])
  const afterConfig = (args: readonly string[]) => args.slice(args.indexOf(FAST_VITEST_CONFIG) + 1)
  expect(
    afterConfig(
      mutationArgs({
        ...call,
        stryker: { timeout: '15s', timeoutFactor: '6', recheck: true, recheckLimit: '3' },
      }),
    ),
  ).toEqual([
    '--timeout',
    '15s',
    '--timeout-factor',
    '6',
    '--recheck',
    '--recheck-limit',
    '3',
    '--json',
    '/o/t.json',
  ])
  expect(
    afterConfig(mutationArgs({ ...call, stryker: { recheck: false, recheckLimit: '0' } })),
  ).toEqual(['--recheck-limit', '0', '--json', '/o/t.json'])
})

it('points at the fast-tier vitest config module that Stryker loads', async () => {
  const module = (await import(FAST_VITEST_CONFIG)) as { default: unknown; fastConfig: unknown }
  expect(typeof module.default).toBe('function')
  expect(typeof module.fastConfig).toBe('function')
})

it('counts a pinned file whose name looks like a range by its own lines, not by the look of the name', () => {
  expect(rangeLines(['a:1-2.ts', 'b.ts:5-7x'], () => 40)).toBe(80)
})

it('writes the plan and the run to differently named JSON files in the output directory', async () => {
  const out = scratch()
  const { exec } = recorder(command => {
    writeJson(valueOf(command.args, '--json') ?? '', { mutate: [], summary: { valid: null } })
    return {}
  })
  const base = { ...context(exec), outDir: out }
  const plan = await mutateMember(changedMember('tools/t'), base, { planOnly: true })
  const run = await mutateMember(changedMember('tools/t'), base, { planOnly: false })
  expect(plan.json).toBe(`${out}/tools__t.plan.json`)
  expect(run.json).toBe(`${out}/tools__t.mutation.json`)
})

it('counts a call as failed when it exits 2 with an earlier JSON in place, or exits 0 without writing one', async () => {
  const out = scratch()
  writeJson(`${out}/tools__t.mutation.json`, { mutate: [], summary: { valid: true } })
  const base = (exec: Executor) => ({ ...context(exec), outDir: out })
  const stale = await mutateMember(
    changedMember('tools/t'),
    base(recorder(() => ({ code: 2, stderr: '崩了' })).exec),
    { planOnly: false },
  )
  expect(stale.error).toBe('mutation.mjs 退出 2：崩了')
  expect(stale.result).toBeUndefined()
  const silent = await mutateMember(
    changedMember('tools/u'),
    base(recorder(() => ({ code: 0, stdout: 'l1\nl2\nl3\nl4\n', stderr: '\n' })).exec),
    { planOnly: false },
  )
  expect(silent.error).toBe('mutation.mjs 退出 0：l2 ⏎ l3 ⏎ l4')
  const signalled = await mutateMember(
    changedMember('tools/v'),
    base(recorder(() => ({ code: null, stderr: 'killed' })).exec),
    { planOnly: false },
  )
  expect(signalled.error).toBe('mutation.mjs 退出 信号：killed')
})

it('gives no results for no members', async () => {
  expect(await mutateAll([], context(gated().exec), 4)).toEqual([])
})

it('weighs the processes of a later member against the ranges still unfinished, not against the finished ones', async () => {
  const fake = gated()
  const all = mutateAll(sized({ a: 1000, b: 100, c: 100, d: 100, e: 100 }), context(fake.exec), 8)
  await fake.settle()
  expect(fake.started).toEqual([
    { member: 'a', workers: 6 },
    { member: 'b', workers: 1 },
    { member: 'c', workers: 1 },
  ])
  await fake.finish('a')
  expect(fake.started.slice(3)).toEqual([
    { member: 'd', workers: 2 },
    { member: 'e', workers: 4 },
  ])
  for (const member of ['b', 'c', 'd', 'e']) await fake.finish(member)
  await all
})

it('lists a range with the member line first, then its entries, then the total', () => {
  expect(planLines([plan('a', ['a/x.ts:1-3', 'a/y.ts:5-5'])], () => 0, 10)).toEqual({
    lines: ['a：2 段、4 行', '  a/x.ts:1-3', '  a/y.ts:5-5', '范围合计 4 行，上限 10'],
    total: 4,
    over: false,
  })
  expect(planLines([{ member: 'b', json: 'j', error: '起不来' }], () => 0, 10).lines).toEqual([
    'b：列范围失败（起不来）',
    '范围合计 0 行，上限 10',
  ])
})

it('names the test files of a member to the mutation run, relative to the member; a member with none runs its whole fast tier', async () => {
  const one = recorder(command => {
    writeJson(valueOf(command.args, '--json') ?? '', { mutate: [], summary: { valid: true } })
    return { code: 0 }
  })
  const named = {
    ...context(one.exec),
    tests: ['tools/t/tests/a.spec.ts', 'tools/u/tests/b.spec.ts', 'tools/t/tests/c.spec.ts'],
  }
  await mutateMember(changedMember('tools/t'), named, { planOnly: false })
  await mutateMember(changedMember('tools/v'), named, { planOnly: false })
  expect(one.calls[0]?.env).toEqual({ OMNE_MUTATION_TESTS: 'tests/a.spec.ts,tests/c.spec.ts' })
  expect(one.calls[1]?.env).toBeUndefined()
})
