import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import {
  closeoutMetrics,
  closeoutMutation,
  COMMANDS,
  cpusFor,
  isCommandName,
  risk,
  runCommand,
  usageExitCode,
  type Deps,
} from '../src/commands.ts'
import { upstreamBuildArgs } from '../src/mutation.ts'
import { CONFIG, fakeRepo, member, recorder, scratch, valueOf, writeJson } from './support.ts'

function deps(overrides: Partial<Deps> & Pick<Deps, 'exec'>): Deps & { printed: string[] } {
  const printed: string[] = []
  return {
    repo: fakeRepo(),
    print: line => printed.push(line),
    scratch: scratch(),
    cpus: 8,
    config: () => CONFIG,
    printed,
    ...overrides,
  }
}

const repo = fakeRepo({
  changedFiles: () => ['tools/t/src/a.ts', 'tools/c/x.json', 'docs/a.md'],
  members: () => [member('tools/t'), member('tools/c', false)],
  read: path => (path === 'tools/t/src/j.ts' ? 'a\nb\nc' : undefined),
})

it('metrics measures against the merge base, builds testable members first, and prints the summary and JSON paths', async () => {
  const { calls, exec } = recorder(command => {
    const json = valueOf(command.args, '--json')
    if (json !== undefined)
      writeJson(json, { functions: [], uncovered: [], testsWithoutAssertions: [], summary: {} })
    return {}
  })
  const d = deps({ repo, exec })
  const out = scratch()
  expect(await closeoutMetrics(['--', '--base', 'B', '--out', out], d)).toBe(0)
  expect(calls[0]?.args).toContain('--filter=@omne-harness/t...')
  expect(calls[0]?.args).not.toContain('--filter=@omne-harness/c...')
  expect(
    calls.filter(c => c.args.includes('--coverage.enabled')).map(c => valueOf(c.args, '--mode')),
  ).toEqual(['fast'])
  expect(calls.filter(c => c.args.includes('--coverage.enabled')).at(0)?.args).toContain(
    '--maxWorkers=4',
  )
  const readings = calls.filter(c => valueOf(c.args, '--base') === 'B-merge-base')
  expect(readings.map(c => valueOf(c.args, '--scope'))).toEqual([
    'tools/t/',
    'tools/c/',
    'docs/a.md',
  ])
  expect(d.printed).toContain(`- tools/t：${out}/tools__t.metrics.json`)
  expect(d.printed).toContain(`- tools/c：${out}/tools__c.metrics.json`)
  expect(d.printed).toContain(`- 成员外：${out}/成员外.metrics.json`)
  expect(readFileSync(`${out}/summary.md`, 'utf8')).toContain('成员外改动 1 个文件，只量复杂度')
})

it('takes a relative --out from the repository root, for the run that writes the coverage and the call that reads it', async () => {
  const root = scratch()
  const { calls, exec } = recorder(command => {
    const reports = command.args.find(arg => arg.startsWith('--coverage.reportsDirectory='))
    if (reports !== undefined) {
      const dir = resolve(command.cwd, reports.slice(reports.indexOf('=') + 1))
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'lcov.info'), 'SF:src/a.ts\nDA:1,1\nend_of_record\n')
    }
    return measured(command)
  })
  mkdirSync(join(root, 'tools/t'), { recursive: true })
  const d = deps({ repo: fakeRepo({ ...repo, root }), exec })
  expect(await closeoutMetrics(['--base', 'B', '--out', 'tmp/reading'], d)).toBe(0)
  expect(calls.find(c => c.args.includes('--coverage.enabled'))?.args).toContain(
    `--coverage.reportsDirectory=${root}/tmp/reading/tools__t/fast`,
  )
  expect(calls.map(c => valueOf(c.args, '--lcov')).filter(value => value !== undefined)).toEqual([
    `${root}/tmp/reading/tools__t/fast/lcov.ran.info`,
  ])
})

it('metrics builds only the members it will measure: one with only a changed test is not built', async () => {
  const { calls, exec } = recorder(measured)
  const changed = (files: string[]) =>
    deps({
      repo: fakeRepo({
        changedFiles: () => files,
        members: () => [member('tools/t'), member('tools/u')],
      }),
      exec,
    })
  const args = ['--base', 'B', '--full', '--out', scratch()]
  expect(
    await closeoutMetrics(args, changed(['tools/t/src/a.ts', 'tools/u/tests/b.spec.ts'])),
  ).toBe(0)
  expect(calls[0]?.args).toContain('--filter=@omne-harness/t...')
  expect(calls[0]?.args).not.toContain('--filter=@omne-harness/u...')
  calls.length = 0
  expect(await closeoutMetrics(args, changed(['tools/u/tests/b.spec.ts']))).toBe(0)
  expect(calls.map(call => call.command)).toEqual([process.execPath])
})

it('metrics stops with exit 1 when the build fails', async () => {
  const { calls, exec } = recorder(() => ({ code: 1, stderr: 'tsc 报错' }))
  const d = deps({ repo, exec })
  expect(await closeoutMetrics(['--base', 'B', '--out', scratch()], d)).toBe(1)
  expect(calls).toHaveLength(1)
  expect(d.printed.join('\n')).toContain('tsc 报错')
})

const planned = (mutate: string[]) =>
  recorder(command => {
    const json = valueOf(command.args, '--json')
    if (json !== undefined)
      writeJson(json, {
        mutate,
        summary: { valid: command.args.includes('--plan-only') ? null : true },
      })
    return {}
  })

it('mutation with --plan-only lists the range and neither builds nor runs', async () => {
  const { calls, exec } = planned(['tools/t/src/a.ts:1-10'])
  const d = deps({ repo, exec })
  expect(
    await closeoutMutation(
      ['--base', 'B', '--scope', 'tools/', '--plan-only', '--out', scratch()],
      d,
    ),
  ).toBe(0)
  expect(calls).toHaveLength(1)
  expect(calls[0]?.args).toContain('--plan-only')
  expect(d.printed).toContain('tools/t：1 段、10 行')
  expect(d.printed).toContain('没有 test 脚本、不变异：tools/c')
})

it('mutation refuses an over-limit range with exit 2 and never starts Stryker', async () => {
  const { calls, exec } = planned(['tools/t/src/a.ts:1-700'])
  const d = deps({ repo, exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], d)).toBe(2)
  expect(calls.every(c => c.args.includes('--plan-only'))).toBe(true)
  expect(
    await closeoutMutation(
      ['--base', 'B', '--max-lines', '700', '--out', scratch()],
      deps({ repo, exec }),
    ),
  ).toBe(0)
})

it('mutation includes a pinned file and its member even when that file did not change', async () => {
  const { calls, exec } = planned(['tools/t/src/j.ts'])
  const d = deps({ repo: fakeRepo({ ...repo, changedFiles: () => [] }), exec })
  expect(
    await closeoutMutation(['--base', 'B', '--files', 'tools/t/src/j.ts', '--out', scratch()], d),
  ).toBe(0)
  expect(d.printed).toContain('tools/t：1 段、3 行')
  expect(calls.map(c => c.command)).toContain('pnpm')
  expect(valueOf(calls.at(-1)?.args ?? [], '--files')).toBe('tools/t/src/j.ts')
})

it('mutation exits 1 after the range when a member could not be listed, and prints the failure line', async () => {
  const { calls, exec } = recorder(() => ({ code: 2, stderr: 'pqw 起不来' }))
  const d = deps({ repo, exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], d)).toBe(1)
  expect(calls).toHaveLength(1)
  expect(d.printed).toContain('tools/t：列范围失败（mutation.mjs 退出 2：pqw 起不来）')
})

it('mutation with no member that has tests lists the range and exits 0 without a build or a run', async () => {
  const { calls, exec } = planned([])
  const d = deps({
    repo: fakeRepo({ ...repo, members: () => [member('tools/c', false)] }),
    exec,
  })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], d)).toBe(0)
  expect(calls).toHaveLength(0)
  expect(d.printed).toContain('没有 test 脚本、不变异：tools/c')
  expect(d.printed).toContain('范围合计 0 行，上限 600')
})

it('mutation skips a member whose range is empty: no build, no Stryker, exit 0', async () => {
  const { calls, exec } = recorder(command => {
    const json = valueOf(command.args, '--json')
    const member = valueOf(command.args, '--project')
    if (json !== undefined)
      writeJson(json, {
        mutate: member === 'tools/t' ? ['tools/t/src/a.ts:1-10'] : [],
        summary: { valid: command.args.includes('--plan-only') ? null : true },
      })
    return {}
  })
  const d = deps({
    repo: fakeRepo({
      ...repo,
      changedFiles: () => ['tools/t/src/a.ts', 'tools/u/README.md'],
      members: () => [member('tools/t'), member('tools/u')],
    }),
    exec,
  })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], d)).toBe(0)
  expect(d.printed).toContain('tools/u：0 段、0 行')
  expect(d.printed).toContain('范围为空、不变异：tools/u')
  const runs = calls.filter(c => c.command !== 'pnpm' && !c.args.includes('--plan-only'))
  expect(runs.map(c => valueOf(c.args, '--project'))).toEqual(['tools/t'])
  const builds = calls.filter(c => c.command === 'pnpm').map(c => c.args)
  expect(builds).toEqual([upstreamBuildArgs(['@omne-harness/t'])])
})

it('mutation with only empty ranges builds nothing and exits 0', async () => {
  const { calls, exec } = planned([])
  const d = deps({ repo, exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], d)).toBe(0)
  expect(calls.every(c => c.args.includes('--plan-only'))).toBe(true)
  expect(d.printed).toContain('范围为空、不变异：tools/t')
})

it('mutation exits 1 without running Stryker when the upstream build fails', async () => {
  const { calls, exec } = recorder(command => {
    const json = valueOf(command.args, '--json')
    if (json !== undefined)
      writeJson(json, { mutate: ['tools/t/src/a.ts:1-10'], summary: { valid: null } })
    return command.command === 'pnpm' ? { code: 1, stderr: 'turbo 报错' } : {}
  })
  const d = deps({ repo, exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], d)).toBe(1)
  expect(calls.filter(c => c.command !== 'pnpm').every(c => c.args.includes('--plan-only'))).toBe(
    true,
  )
  expect(d.printed.join('\n')).toContain('turbo 报错')
})

it('mutation prints each member line after the run and exits 1 when a measurement is invalid', async () => {
  const { exec } = recorder(command => {
    const json = valueOf(command.args, '--json')
    if (json !== undefined)
      writeJson(json, {
        mutate: ['tools/t/src/a.ts:1-10'],
        summary: command.args.includes('--plan-only')
          ? { valid: null }
          : { valid: false, invalidReason: '初跑没过' },
      })
    return {}
  })
  const d = deps({ repo, exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], d)).toBe(1)
  expect(d.printed.some(line => line.startsWith('tools/t：测量无效（初跑没过）'))).toBe(true)
  expect(d.printed.at(-1)).toMatch(/^限制：/)
})

it('mutation hands the time limit factor and the recheck switch to the run of mutation.mjs', async () => {
  const { calls, exec } = planned(['tools/t/src/a.ts:1-10'])
  const d = deps({ repo, exec })
  expect(
    await closeoutMutation(
      ['--base', 'B', '--timeout-factor', '6', '--recheck', '--out', scratch()],
      d,
    ),
  ).toBe(0)
  const run = calls.find(call => call.args.includes('--json') && !call.args.includes('--plan-only'))
  expect(valueOf(run?.args ?? [], '--timeout-factor')).toBe('6')
  expect(run?.args).toContain('--recheck')
  expect(run?.args).not.toContain('--timeout')
})

it('mutation takes the time limit constant and the recheck limit too, and metrics takes none of the four', async () => {
  const { calls, exec } = planned(['tools/t/src/a.ts:1-10'])
  const d = deps({ repo, exec })
  expect(
    await closeoutMutation(
      ['--base', 'B', '--timeout', '15s', '--recheck-limit', '3', '--out', scratch()],
      d,
    ),
  ).toBe(0)
  const run = calls.find(call => call.args.includes('--json') && !call.args.includes('--plan-only'))
  expect(valueOf(run?.args ?? [], '--timeout')).toBe('15s')
  expect(valueOf(run?.args ?? [], '--recheck-limit')).toBe('3')
  for (const flag of ['--timeout', '--timeout-factor', '--recheck-limit'])
    await expect(runCommand(closeoutMetrics, ['--base', 'B', flag, '1'], d)).resolves.toBe(2)
  await expect(runCommand(closeoutMetrics, ['--base', 'B', '--recheck'], d)).resolves.toBe(2)
})

it('risk reads the toolchain list from github-gate, matches it through git and exits 1 when the list is missing', async () => {
  const seen: string[][] = []
  const withList = fakeRepo({
    changedFiles: () => ['package.json', 'docs/a.md'],
    show: (ref, path) =>
      ref === 'origin/github-gate' && path === 'gate/toolchain-paths.txt'
        ? '# c\npackage.json\n'
        : undefined,
    changedMatching: (_, specs) => {
      seen.push([...specs])
      return ['package.json']
    },
  })
  const d = deps({ repo: withList, exec: recorder().exec })
  expect(await risk(['--base', 'B'], d)).toBe(0)
  expect(seen).toEqual([[':(glob)package.json']])
  expect(d.printed[0]).toMatch(/^风险级别 L3/)
  const without = deps({ repo: fakeRepo({ changedFiles: () => ['a.ts'] }), exec: recorder().exec })
  expect(await risk(['--base', 'B'], without)).toBe(1)
  expect(without.printed.at(-1)).toMatch(/^没判的规则：工具链路径/)
})

it('turns usage errors into exit 2 and lets other errors through', async () => {
  const d = deps({ exec: recorder().exec })
  expect(await runCommand(risk, [], d)).toBe(2)
  expect(d.printed).toEqual(['要给 --base <起点>'])
  await expect(
    runCommand(
      async () => {
        throw new Error('boom')
      },
      [],
      d,
    ),
  ).rejects.toThrow('boom')
})

it('takes the tokens it was given as its CPU count, and the cores of the machine when it has none', () => {
  expect(cpusFor({ OMNE_WORKER_BUDGET: '3' }, 8)).toBe(3)
  expect(cpusFor({ OMNE_WORKER_BUDGET: '12' }, 8)).toBe(12)
  expect(cpusFor({}, 8)).toBe(8)
  for (const bad of ['', '0', 'x', '03', '3x', '-3', '3.5'])
    expect(cpusFor({ OMNE_WORKER_BUDGET: bad }, 8)).toBe(8)
})

it('knows its three commands by name, and a missing or unknown name is no command', () => {
  expect(Object.keys(COMMANDS)).toEqual(['metrics', 'mutation', 'risk'])
  expect(COMMANDS).toMatchObject({ metrics: closeoutMetrics, mutation: closeoutMutation, risk })
  for (const name of ['metrics', 'mutation', 'risk']) expect(isCommandName(name)).toBe(true)
  for (const name of [undefined, '', '--help', 'metric', 'Metrics', 'toString', 'constructor'])
    expect(isCommandName(name)).toBe(false)
})

it('prints the usage with exit 0 only for --help, and with exit 2 for a missing or unknown command', () => {
  expect(usageExitCode('--help')).toBe(0)
  expect(usageExitCode(undefined)).toBe(2)
  expect(usageExitCode('bogus')).toBe(2)
  expect(usageExitCode('-h')).toBe(2)
})

const measured = (command: { args: readonly string[] }) => {
  const json = valueOf(command.args, '--json')
  if (json !== undefined)
    writeJson(json, { functions: [], uncovered: [], testsWithoutAssertions: [], summary: {} })
  return {}
}

it('metrics writes into omne-closeout/<commit>[-dirty]/metrics under the scratch directory when --out is not given', async () => {
  const clean = deps({ repo, exec: recorder(measured).exec })
  expect(await closeoutMetrics(['--base', 'B'], clean)).toBe(0)
  expect(clean.printed).toContain(
    `- tools/t：${clean.scratch}/omne-closeout/abcdef123/metrics/tools__t.metrics.json`,
  )
  const dirty = deps({
    repo: fakeRepo({ ...repo, dirty: () => true }),
    exec: recorder(measured).exec,
  })
  expect(await closeoutMetrics(['--base', 'B'], dirty)).toBe(0)
  expect(dirty.printed).toContain(
    `- tools/t：${dirty.scratch}/omne-closeout/abcdef123-dirty/metrics/tools__t.metrics.json`,
  )
})

it('mutation writes its JSON into omne-closeout/<commit>[-dirty]/mutation under the scratch directory when --out is not given', async () => {
  for (const dirty of [false, true]) {
    const { calls, exec } = planned(['tools/t/src/a.ts:1-10'])
    const d = deps({ repo: fakeRepo({ ...repo, dirty: () => dirty }), exec })
    expect(await closeoutMutation(['--base', 'B', '--plan-only'], d)).toBe(0)
    expect(valueOf(calls[0]?.args ?? [], '--json')).toBe(
      `${d.scratch}/omne-closeout/abcdef123${dirty ? '-dirty' : ''}/mutation/tools__t.plan.json`,
    )
  }
})

it('metrics shows the last ten lines of a failed build, from stdout when stderr is blank, and names a signal', async () => {
  const many = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n')
  const loud = deps({ repo, exec: recorder(() => ({ code: 1, stderr: `${many}\n` })).exec })
  expect(await closeoutMetrics(['--base', 'B', '--out', scratch()], loud)).toBe(1)
  expect(loud.printed[0]).toContain('退出 1')
  expect(loud.printed[0]).toContain(
    'pnpm exec node scripts/turbo-exact.mjs run build --output-logs=errors-only',
  )
  expect(loud.printed[1]).toBe(many.split('\n').slice(2).join('\n'))
  const quiet = deps({
    repo,
    exec: recorder(() => ({ code: null, stderr: ' \n', stdout: 'from stdout\n' })).exec,
  })
  expect(await closeoutMetrics(['--base', 'B', '--out', scratch()], quiet)).toBe(1)
  expect(quiet.printed[0]).toContain('退出 信号')
  expect(quiet.printed[1]).toBe('from stdout')
})

it('metrics passes --scope, --full and --workers on: only the scoped files, both tiers, the given process count', async () => {
  const { calls, exec } = recorder(measured)
  const d = deps({ repo, exec })
  const args = [
    '--base',
    'B',
    '--scope',
    'tools/t/',
    '--full',
    '--workers',
    '3',
    '--out',
    scratch(),
  ]
  expect(await closeoutMetrics(args, d)).toBe(0)
  const coverage = calls.filter(c => c.args.includes('--coverage.enabled'))
  expect(coverage.map(c => valueOf(c.args, '--mode'))).toEqual(['fast', 'slow'])
  expect(coverage.every(c => c.args.includes('--maxWorkers=3'))).toBe(true)
  expect(
    calls
      .filter(c => valueOf(c.args, '--base') === 'B-merge-base')
      .map(c => valueOf(c.args, '--scope')),
  ).toEqual(['tools/t/'])
  expect(d.printed.some(line => line.startsWith('- 成员外'))).toBe(false)
})

it('metrics neither builds nor measures outside files when no changed member has tests and nothing lies outside members', async () => {
  const { calls, exec } = recorder(measured)
  const d = deps({
    repo: fakeRepo({ ...repo, changedFiles: () => ['tools/c/x.json'] }),
    exec,
  })
  expect(await closeoutMetrics(['--base', 'B', '--out', scratch()], d)).toBe(0)
  expect(calls.some(c => c.command === 'pnpm')).toBe(false)
  expect(calls).toHaveLength(1)
  expect(d.printed.some(line => line.startsWith('- 成员外'))).toBe(false)
})

it('metrics prints the summary lines first, then a blank line, then the JSON path of every member', async () => {
  const out = scratch()
  const d = deps({ repo, exec: recorder(measured).exec })
  expect(await closeoutMetrics(['--base', 'B', '--out', out], d)).toBe(0)
  const summary = readFileSync(`${out}/summary.md`, 'utf8').trimEnd().split('\n')
  expect(summary.length).toBeLessThanOrEqual(12)
  expect(d.printed.slice(0, summary.length + 1)).toEqual([...summary, ''])
  const rest = d.printed.slice(summary.length + 1)
  expect(rest[0]).toContain(`${out}/summary.md`)
  expect(rest.slice(1)).toEqual([
    `- tools/t：${out}/tools__t.metrics.json`,
    `- tools/c：${out}/tools__c.metrics.json`,
    `- 成员外：${out}/成员外.metrics.json`,
  ])
})

it('metrics exits 1 when only one of several readings fails, and still lists every JSON path', async () => {
  const { exec } = recorder(command => {
    if (valueOf(command.args, '--scope') === 'tools/c/') return { code: 2, stderr: 'pqw 报错' }
    return measured(command)
  })
  const d = deps({ repo, exec })
  const out = scratch()
  expect(await closeoutMetrics(['--base', 'B', '--out', out], d)).toBe(1)
  expect(d.printed).toContain(`- tools/t：${out}/tools__t.metrics.json`)
  expect(d.printed).toContain(`- tools/c：${out}/tools__c.metrics.json`)
  expect(d.printed.some(line => line.startsWith('读数失败：tools/c（metrics.mjs 退出 2'))).toBe(
    true,
  )
})

const twoMembers = fakeRepo({
  changedFiles: () => ['tools/t/src/a.ts', 'tools/u/src/b.ts'],
  members: () => [member('tools/t'), member('tools/u')],
})

it('mutation with --scope lists only the scoped part of a member and leaves out members the scope does not reach', async () => {
  const { calls, exec } = planned(['tools/t/src/a.ts:1-10'])
  const d = deps({ repo: twoMembers, exec })
  expect(
    await closeoutMutation(
      ['--base', 'B', '--scope', 'tools/t/src/a.ts', '--plan-only', '--out', scratch()],
      d,
    ),
  ).toBe(0)
  expect(calls.map(c => [valueOf(c.args, '--project'), valueOf(c.args, '--scope')])).toEqual([
    ['tools/t', 'tools/t/src/a.ts'],
  ])
})

it('mutation without --scope lists every changed member, and adds a pinned file to the member scope list', async () => {
  const { calls, exec } = planned(['tools/t/src/a.ts:1-10'])
  const d = deps({ repo: twoMembers, exec })
  expect(
    await closeoutMutation(
      ['--base', 'B', '--files', 'tools/t/src/j.ts', '--plan-only', '--out', scratch()],
      d,
    ),
  ).toBe(0)
  expect(calls.map(c => [valueOf(c.args, '--project'), valueOf(c.args, '--scope')])).toEqual([
    ['tools/t', 'tools/t/'],
    ['tools/u', 'tools/u/'],
  ])
})

it('mutation prints the base it measures from before the member ranges, and names each member without tests', async () => {
  const { exec } = planned([])
  const d = deps({
    repo: fakeRepo({
      ...repo,
      changedFiles: () => ['tools/c/x.json', 'tools/d/y.json'],
      members: () => [member('tools/c', false), member('tools/d', false)],
    }),
    exec,
  })
  expect(await closeoutMutation(['--base', 'B', '--plan-only', '--out', scratch()], d)).toBe(0)
  expect(d.printed).toEqual([
    '没有 test 脚本、不变异：tools/c、tools/d',
    '差分变异范围：基线 B-merge-b 到工作树；只跑快层',
    '范围合计 0 行，上限 600',
  ])
  const all = deps({ repo, exec })
  expect(await closeoutMutation(['--base', 'B', '--plan-only', '--out', scratch()], all)).toBe(0)
  expect(all.printed.filter(line => line.startsWith('没有 test 脚本'))).toEqual([
    '没有 test 脚本、不变异：tools/c',
  ])
  const testable = deps({ repo: twoMembers, exec })
  expect(await closeoutMutation(['--base', 'B', '--plan-only', '--out', scratch()], testable)).toBe(
    0,
  )
  expect(testable.printed.some(line => line.startsWith('没有 test 脚本'))).toBe(false)
})

it('risk falls back to the local github-gate branch when origin/github-gate has no list', async () => {
  const seen: string[] = []
  const d = deps({
    repo: fakeRepo({
      changedFiles: () => ['package.json'],
      show: (ref, path) => {
        seen.push(ref)
        return ref === 'github-gate' && path === 'gate/toolchain-paths.txt'
          ? 'package.json\n'
          : undefined
      },
      changedMatching: () => ['package.json'],
    }),
    exec: recorder().exec,
  })
  expect(await risk(['--base', 'B'], d)).toBe(0)
  expect(seen).toEqual(['origin/github-gate', 'github-gate'])
  expect(d.printed.some(line => /^- L3 .+：package\.json$/u.test(line))).toBe(true)
  expect(d.printed.join('\n')).not.toContain('不完整')
})

it('risk reports an unreadable toolchain list as incomplete, names where it looked, and invents no toolchain hit', async () => {
  const d = deps({
    repo: fakeRepo({
      changedFiles: () => ['package.json'],
      changedMatching: () => ['package.json'],
    }),
    exec: recorder().exec,
  })
  expect(await risk(['--base', 'B'], d)).toBe(1)
  expect(d.printed.join('\n')).not.toContain('- L3')
  expect(d.printed.at(-1)).toContain('origin/github-gate 与 github-gate')
  expect(d.printed[0]).toContain('不完整')
})

it('risk raises a change to a member public entry to L2, reading each member package.json and skipping members without one', async () => {
  const d = deps({
    repo: fakeRepo({
      changedFiles: () => ['packages/a/b/src/index.ts'],
      members: () => [member('packages/a/b'), member('packages/a/c')],
      read: path =>
        path === 'packages/a/b/package.json'
          ? JSON.stringify({ exports: { '.': { source: './src/index.ts' } } })
          : undefined,
      show: () => '',
    }),
    exec: recorder().exec,
  })
  expect(await risk(['--base', 'B'], d)).toBe(0)
  expect(d.printed[0]).toMatch(/^风险级别 L2/u)
  expect(d.printed.some(line => /^- L2 .+：packages\/a\/b\/src\/index\.ts$/u.test(line))).toBe(true)
})

it('mutation names every member with an empty range on one line, and none when every range has code', async () => {
  const { exec } = recorder(command => {
    const json = valueOf(command.args, '--json')
    if (json !== undefined)
      writeJson(json, {
        mutate: valueOf(command.args, '--project') === 'tools/t' ? ['tools/t/src/a.ts:1-10'] : [],
        summary: { valid: command.args.includes('--plan-only') ? null : true },
      })
    return {}
  })
  const three = fakeRepo({
    changedFiles: () => ['tools/t/src/a.ts', 'tools/u/README.md', 'tools/v/README.md'],
    members: () => [member('tools/t'), member('tools/u'), member('tools/v')],
  })
  const d = deps({ repo: three, exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], d)).toBe(0)
  expect(d.printed.filter(line => line.startsWith('范围为空'))).toEqual([
    '范围为空、不变异：tools/u、tools/v',
  ])
  const full = deps({ repo: twoMembers, exec: planned(['tools/t/src/a.ts:1-10']).exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], full)).toBe(0)
  expect(full.printed.some(line => line.startsWith('范围为空'))).toBe(false)
})

it('mutation with --tests says how many test files were named and what that does to the verdicts', async () => {
  const { exec } = planned(['tools/t/src/a.ts:1-10'])
  const named = deps({ repo, exec })
  await closeoutMutation(
    ['--base', 'B', '--tests', 'tools/t/tests/a.spec.ts', '--plan-only', '--out', scratch()],
    named,
  )
  expect(named.printed.some(line => line.startsWith('点名用例 1 份'))).toBe(true)
  const whole = deps({ repo, exec })
  await closeoutMutation(['--base', 'B', '--plan-only', '--out', scratch()], whole)
  expect(whole.printed.some(line => line.startsWith('点名用例'))).toBe(false)
})

it('mutation refuses a named test it cannot use, says paths start at the repository root, and starts nothing', async () => {
  const files = ['tools/t/tests/a.spec.ts', 'tools/c/tests/c.spec.ts', 'tests/other.spec.ts']
  for (const [named, reason] of [
    ['tests/a.spec.ts', '不是仓库里的一份文件'],
    ['tools/t/tests/gone.spec.ts', '不是仓库里的一份文件'],
    ['tools/c/tests/c.spec.ts', '不归任何会变异的改动成员'],
    ['tests/other.spec.ts', '不归任何会变异的改动成员'],
  ] as const) {
    const { calls, exec } = planned(['tools/t/src/a.ts:1-10'])
    const d = deps({
      repo: fakeRepo({ ...repo, hasFile: path => files.includes(path) }),
      exec,
    })
    const args = ['--base', 'B', '--tests', 'tools/t/tests/a.spec.ts', named, '--out', scratch()]
    expect(await runCommand(closeoutMutation, args, d)).toBe(2)
    expect(calls).toEqual([])
    expect(d.printed.join('\n')).toContain(`${named}（${reason}）`)
    expect(d.printed.join('\n')).toContain('路径从仓库根写')
  }
})

it('mutation says at once that a member one level below the root cannot be measured, and measures the others', async () => {
  const shallow = (changed: string[]) =>
    fakeRepo({
      changedFiles: () => changed,
      members: () => [member('benchmarks'), member('tools/t')],
    })
  const { calls, exec } = planned(['benchmarks/src/a.ts:1-10'])
  const alone = deps({ repo: shallow(['benchmarks/src/a.ts']), exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], alone)).toBe(1)
  expect(calls.every(call => call.args.includes('--plan-only'))).toBe(true)
  expect(alone.printed.join('\n')).toMatch(/benchmarks：测量无效（.*沙箱比成员深一层/u)

  calls.length = 0
  const both = deps({ repo: shallow(['benchmarks/src/a.ts', 'tools/t/src/a.ts']), exec })
  expect(await closeoutMutation(['--base', 'B', '--out', scratch()], both)).toBe(1)
  const run = calls.filter(call => !call.args.includes('--plan-only'))
  expect(
    run.map(
      call => call.args.find(arg => arg.startsWith('--filter=')) ?? valueOf(call.args, '--project'),
    ),
  ).toEqual(['--filter=@omne-harness/t^...', 'tools/t'])
  expect(both.printed.some(line => line.startsWith('tools/t：杀死'))).toBe(true)
  expect(both.printed.join('\n')).toMatch(/benchmarks：测量无效/u)
})
