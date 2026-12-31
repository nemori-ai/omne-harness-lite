import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { closeoutMetrics, closeoutMutation, runCommand, type Deps } from '../src/commands.ts'
import { recheckGuarded } from '../src/guarded-sites.ts'
import { parseGuards, type Guard } from '../src/guards.ts'
import type { MemberMutation, PqwMutation } from '../src/mutation.ts'
import type { Command, Outcome } from '../src/process.ts'
import { gitRepo } from '../src/repo.ts'
import { copiedMembers, layOut } from '../src/sandbox.ts'
import {
  CONFIG,
  NO_STRYKER_OPTIONS,
  changedMember,
  fakeRepo,
  member,
  recorder,
  scratch,
  valueOf,
  writeJson,
} from './support.ts'

const SOURCE = 'm/core/src/a.ts'
const GUARD: Guard = {
  files: [SOURCE],
  member: 'm/host',
  tier: 'slow',
  tests: ['m/host/tests/a.spec.ts'],
}
const planOf = (...guards: unknown[]) => JSON.stringify({ guards })

const CORE = member('m/core')
const BETWEEN = { ...member('m/between'), dependencies: [CORE.name] }
const OTHER = member('m/other')
const HOST = { ...member('m/host'), dependencies: [BETWEEN.name, OTHER.name] }
const MEMBERS = [CORE, BETWEEN, OTHER, HOST]

function repository(text = 'one two three'): string {
  const root = scratch()
  for (const [path, content] of Object.entries({
    [SOURCE]: text,
    'm/between/src/b.ts': '',
    'm/other/src/o.ts': '',
    'm/host/tests/a.spec.ts': '',
    'm/SPEC.md': '',
    'package.json': '{}',
    '.git': 'gitdir: elsewhere',
  })) {
    mkdirSync(join(root, dirname(path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

it('copies the changed member, the member of the tests and those between, and links the rest', () => {
  expect(copiedMembers('m/core', 'm/host', MEMBERS)).toEqual(['m/between', 'm/core', 'm/host'])
  expect(copiedMembers('m/core', 'm/core', MEMBERS)).toEqual(['m/core'])
  const far = { ...member('m/far'), dependencies: [HOST.name, 'not-a-member'] }
  const ring = { ...CORE, dependencies: [far.name] }
  expect(copiedMembers('m/core', 'm/far', [ring, BETWEEN, OTHER, HOST, far])).toEqual([
    'm/between',
    'm/core',
    'm/far',
    'm/host',
  ])
  const root = repository()
  mkdirSync(join(root, 'm/host/node_modules'))
  symlinkSync('../../core', join(root, 'm/host/node_modules/core'))
  const sandbox = join(scratch(), 'box')
  layOut(root, sandbox, ['m/core', 'm/host'])
  expect(readdirSync(sandbox).sort()).toEqual(['m', 'package.json'])
  writeFileSync(join(sandbox, SOURCE), 'broken')
  expect(readFileSync(join(root, SOURCE), 'utf8')).toBe('one two three')
  expect(readFileSync(join(sandbox, 'm/host/node_modules/core/src/a.ts'), 'utf8')).toBe('broken')
  writeFileSync(join(sandbox, 'm/other/src/o.ts'), 'linked')
  expect(readFileSync(join(root, 'm/other/src/o.ts'), 'utf8')).toBe('linked')
})

it.each([
  ['not json', '"guards"'],
  [planOf({ files: [], member: 'm/host', tier: 'slow', tests: GUARD.tests }), '第 1 行'],
  [planOf(GUARD, { ...GUARD, tier: 'both' }), '第 2 行'],
  [planOf(null), '第 1 行'],
  [planOf('m/host'), '第 1 行'],
  [planOf({ ...GUARD, member: 3 }), '第 1 行'],
  [planOf({ ...GUARD, tests: [...GUARD.tests, 3] }), '第 1 行'],
  ['{"guards": {}}', '"guards"'],
  [planOf({ ...GUARD, member: 'm/gone' }), 'm/gone（不是成员）'],
  [planOf({ ...GUARD, files: ['src/a.ts'] }), 'src/a.ts（不是仓库里的一份文件）'],
  [planOf({ ...GUARD, tests: ['m/host/tests/no.spec.ts'] }), 'm/host/tests/no.spec.ts（不是'],
  [planOf({ ...GUARD, tests: ['m/other/src/o.ts'] }), 'm/other/src/o.ts（不在 m/host 里）'],
])('refuses a plan it cannot use, exit 2 and nothing started: %s', async (text, why) => {
  const root = repository()
  const { calls, exec } = recorder()
  const printed: string[] = []
  const deps: Deps = {
    repo: fakeRepo({
      root,
      changedFiles: () => [SOURCE],
      members: () => MEMBERS,
      hasFile: path => path === 'plan.json' || existsSync(join(root, path)),
      read: () => text,
    }),
    exec,
    print: line => printed.push(line),
    scratch: scratch(),
    cpus: 8,
    config: () => CONFIG,
  }
  const args = ['--base', 'B', '--guards', 'plan.json', '--out', scratch()]
  for (const command of [closeoutMetrics, closeoutMutation])
    expect(await runCommand(command, args, deps)).toBe(2)
  expect(printed[0]).toContain(why)
  expect(calls).toEqual([])
})

it('the plan this repository ships names files that are there', () => {
  const repo = gitRepo(import.meta.dirname)
  const path = 'tools/pqw-adapter/guards.json'
  const text = repo.read(path) ?? ''
  expect(
    parseGuards(path, text, { hasFile: repo.hasFile, members: repo.members() }).length,
  ).toBeGreaterThan(0)
})

type Site = NonNullable<PqwMutation['sites']>[number]
const site = (word: string, mutant: string, verdict: string, file = SOURCE): Site => {
  const start = 'one two three'.indexOf(word)
  return {
    file,
    unit: 'f',
    line: 1,
    original: word,
    start,
    end: start + word.length,
    mutant,
    verdict,
  }
}

function recheck(sites: Site[], respond: (seen: string, call: Command) => Partial<Outcome>) {
  const root = repository()
  const outDir = scratch()
  const seen: string[] = []
  const { calls, exec } = recorder(command => {
    expect(command.cwd.startsWith(join(outDir, 'guards'))).toBe(true)
    const box = command.cwd.slice(0, command.cwd.indexOf('/m/', outDir.length))
    const text = readFileSync(join(box, SOURCE), 'utf8')
    // What is broken is a copy: the working tree holds its own bytes while each command runs.
    expect(readFileSync(join(root, SOURCE), 'utf8')).toBe('one two three')
    seen.push(text)
    return respond(text, command)
  })
  const json = join(outDir, 'core.mutation.json')
  const count = (verdict: string) => sites.filter(item => item.verdict === verdict).length
  const uncovered = count('uncovered') === sites.length
  const given: MemberMutation = {
    member: 'm/core',
    json,
    result: {
      mutate: [SOURCE],
      sites,
      survivors: sites.filter(item => item.verdict === 'survived'),
      summary: {
        killed: count('killed'),
        survived: count('survived'),
        uncovered: count('uncovered'),
        score: null,
        valid: !uncovered,
        invalidReason: uncovered ? '全部位点无覆盖' : null,
      },
    },
  }
  const run = (guards: readonly Guard[] = [GUARD]) =>
    recheckGuarded(
      given,
      changedMember('m/core', { files: [SOURCE] }),
      { root, base: 'b', files: [], tests: [], outDir, exec, stryker: NO_STRYKER_OPTIONS },
      { guards, members: MEMBERS, cpus: 2 },
    )
  return { run, given, calls, seen, root, outDir, json }
}

const isBuild = (call: Command) => call.args.at(-1) === 'build'

it('judges again by the guards each site of a guarded file the fast tier left open, and puts the verdicts in the report', async () => {
  const sites = [
    site('one', '1', 'killed'),
    site('two', '2', 'uncovered'),
    site('two', 'x', 'survived'),
    site('three', '3', 'uncovered'),
    site('three', 'hang', 'uncovered'),
  ]
  const { run, calls, seen, root, outDir, json } = recheck(sites, (text, call) => {
    if (isBuild(call)) return { code: text === 'one x three' ? 2 : 0 }
    if (text.includes('hang')) return { code: null, timedOut: true }
    return { code: text === 'one 2 three' ? 1 : 0 }
  })
  const answer = await run()
  expect(answer.result?.sites?.map(({ mutant, verdict }) => [mutant, verdict])).toEqual([
    ['1', 'killed'],
    ['2', 'killed'],
    ['x', 'typed'],
    ['3', 'survived'],
    ['hang', 'killed'],
  ])
  expect(answer.result?.summary).toMatchObject({
    killed: 3,
    survived: 1,
    typed: 1,
    uncovered: 0,
    score: 0.75,
    valid: true,
    invalidReason: null,
  })
  expect(answer.result?.survivors?.map(item => item.mutant)).toEqual(['3'])
  expect(answer.rechecked).toEqual({ sites: 4, guards: [GUARD] })
  expect(JSON.parse(readFileSync(json, 'utf8'))).toEqual(answer.result)
  expect(seen.slice(0, 2)).toEqual(['one two three', 'one two three'])
  expect(seen.some(text => text.includes('1'))).toBe(false)
  const tests = calls.filter(call => !isBuild(call))
  expect(tests.every(call => call.cwd.endsWith('/m/host'))).toBe(true)
  expect(valueOf(tests[0]?.args ?? [], '--mode')).toBe('slow')
  expect(tests[0]?.args).toContain('--bail=1')
  expect(tests[0]?.args.at(-1)).toBe('tests/a.spec.ts')
  expect(tests[0]?.timeoutMs).toBeUndefined()
  expect(tests.slice(1).every(call => (call.timeoutMs ?? 0) >= 60_000)).toBe(true)
  expect(readFileSync(join(root, SOURCE), 'utf8')).toBe('one two three')
  expect(readdirSync(join(outDir, 'guards'))).toEqual([])
})

it('measures a member whose sites are all uncovered by its own tier, which is what a guard is for', async () => {
  const { run } = recheck([site('two', '2', 'uncovered')], (text, call) => ({
    code: isBuild(call) || text === 'one two three' ? 0 : 1,
  }))
  expect((await run()).result?.summary).toMatchObject({ valid: true, killed: 1, score: 1 })
})

it('says the measurement is invalid when a guard does not pass on the unbroken source, and breaks nothing', async () => {
  const { run, seen } = recheck([site('two', '2', 'uncovered')], (_, call) => ({
    code: isBuild(call) ? 0 : 1,
  }))
  expect((await run()).error).toBe('m/host 的守护用例没改坏时就没通过')
  expect(new Set(seen)).toEqual(new Set(['one two three']))
  const unbuilt = recheck([site('two', '2', 'uncovered')], () => ({ code: 1 }))
  expect((await unbuilt.run()).error).toBe('沙箱里没改坏时就构建不过')
})

it('leaves the working tree and no sandbox behind when a command cannot be started', async () => {
  let started = 0
  const { run, root, outDir } = recheck([site('two', '2', 'uncovered')], () => {
    started += 1
    if (started > 2) throw new Error('spawn failed')
    return {}
  })
  await expect(run()).rejects.toThrow('spawn failed')
  expect(readFileSync(join(root, SOURCE), 'utf8')).toBe('one two three')
  expect(readdirSync(join(outDir, 'guards'))).toEqual([])
})

it('runs for a site only the guards of its file, and every one of them until one is red', async () => {
  const second: Guard = { ...GUARD, member: 'm/other', tier: 'fast', tests: ['m/other/src/o.ts'] }
  const elsewhere: Guard = { ...GUARD, files: ['m/core/src/b.ts'], member: 'm/between' }
  const { run, calls } = recheck([site('two', '2', 'uncovered')], (text, call) => ({
    code: text === 'one 2 three' && call.cwd.endsWith('m/other') ? 1 : 0,
  }))
  const answer = await run([GUARD, elsewhere, second])
  expect(answer.rechecked?.guards).toEqual([GUARD, second])
  expect(answer.result?.sites?.[0]).toMatchObject({ verdict: 'killed', reason: '守护用例' })
  expect(calls.map(call => call.cwd.split('/m/').at(-1))).toEqual([
    'core',
    'host',
    'other',
    'core',
    'host',
    'other',
  ])
})

it('says why a site counts as killed or refused, and calls a member with nothing but refused sites measured', async () => {
  const late = recheck([site('two', '2', 'uncovered')], (text, call) =>
    isBuild(call) || text === 'one two three' ? {} : { code: null, timedOut: true },
  )
  expect((await late.run()).result?.sites?.[0]?.reason).toBe('守护用例超时')
  const typed = recheck([site('two', '2', 'uncovered')], text => ({
    code: text === 'one two three' ? 0 : 2,
  }))
  expect((await typed.run()).result?.summary).toMatchObject({
    typed: 1,
    score: null,
    valid: true,
    invalidReason: null,
  })
})

it('does not judge on top of a measurement that is invalid for a reason of its own, or of one that failed', async () => {
  const { run, given, calls } = recheck(
    [site('one', '1', 'killed'), site('two', '2', 'uncovered')],
    () => ({}),
  )
  Object.assign(given.result?.summary ?? {}, { valid: false, invalidReason: '超时未复核 1 个' })
  expect(await run()).toBe(given)
  Object.assign(given, { result: undefined, error: 'mutation.mjs 退出 2' })
  expect(await run()).toBe(given)
  expect(calls).toEqual([])
})

it('starts nothing for a member no guard speaks of, or with nothing left open', async () => {
  const closed = recheck([site('one', '1', 'killed')], () => ({}))
  expect(await closed.run()).toBe(closed.given)
  const other = recheck([site('two', '2', 'uncovered')], () => ({}))
  expect(await other.run([{ ...GUARD, files: ['m/core/src/b.ts'] }])).toBe(other.given)
  expect([...closed.calls, ...other.calls]).toEqual([])
})

it('mutation builds the guarding member after Stryker, and prints what was judged again', async () => {
  const root = repository()
  const plan = planOf(GUARD)
  const out = scratch()
  const { calls, exec } = recorder(command => {
    const json = valueOf(command.args, '--json')
    if (json !== undefined)
      writeJson(json, {
        mutate: [`${SOURCE}:1-1`],
        sites: command.args.includes('--plan-only') ? [] : [site('two', '2', 'uncovered')],
        summary: command.args.includes('--plan-only') ? {} : { valid: false, uncovered: 1 },
      })
    if (!command.cwd.startsWith(out) || isBuild(command)) return {}
    const text = readFileSync(join(command.cwd, '../core/src/a.ts'), 'utf8')
    return { code: text === 'one two three' ? 0 : 1 }
  })
  const printed: string[] = []
  const deps: Deps = {
    repo: fakeRepo({
      root,
      changedFiles: () => [SOURCE],
      members: () => MEMBERS,
      read: path => (path === 'plan.json' ? plan : 'one two three'),
    }),
    exec,
    print: line => printed.push(line),
    scratch: scratch(),
    cpus: 2,
    config: () => CONFIG,
  }
  expect(await closeoutMutation(['--base', 'B', '--guards', 'plan.json', '--out', out], deps)).toBe(
    0,
  )
  expect(calls.flatMap(call => call.args.filter(arg => arg.startsWith('--filter=')))).toEqual([
    '--filter=@omne-harness/core^...',
    '--filter=@omne-harness/host...',
  ])
  expect(printed).toContain('守护计划重判 1 个位点：m/host slow 1 份')
  expect(printed.find(line => line.startsWith('m/core：杀死 1、存活 0、无覆盖 0'))).toContain(
    '被类型拦下 0',
  )
})
