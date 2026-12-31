import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  fileTree,
  gitTree,
  listTestMembers,
  listWorkspaceMembers,
  ownerOf,
  workspacePatterns,
} from '@omne-harness/repo-toolchain/core/workspace'
import { ledgerHome, parseTestRunsConfig, readTestRunsConfig } from '../src/testing/config.ts'
import { buildLedger, ledgerSummary, type MemberRun } from '../src/testing/ledger.ts'
import { readLoopConfig } from '@omne-harness/repo-toolchain/loop/config'
import type { TimingReport } from '../src/testing/timing-reporter.ts'
import { classify, namePattern, outcomeOf, triageSummary } from '../src/testing/triage.ts'

const ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
const VITEST = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url))
const TIMING_REPORTER = fileURLToPath(new URL('../src/testing/timing-reporter.ts', import.meta.url))

describe('成员清单', () => {
  it('路径归最长的成员目录前缀；目录名只是前缀相同的不算', () => {
    const members = [{ path: 'packages/core/leaf' }, { path: 'packages/core/leaf/nested' }]
    expect(ownerOf('packages/core/leaf/src/a.ts', members)?.path).toBe('packages/core/leaf')
    expect(ownerOf('packages/core/leaf/nested/src/a.ts', members)?.path).toBe(
      'packages/core/leaf/nested',
    )
    expect(ownerOf('packages/core/leaf-extra/src/a.ts', members)).toBeUndefined()
  })

  it('成员模式取自 pnpm-workspace.yaml 的 packages 列表，到下一个顶层键为止', () => {
    const yaml = [
      'packages:',
      '  - packages/*/*',
      "  - 'apps/*'",
      '  # 注释',
      '  - tools/repo-toolchain # 行尾注释',
      '',
      'catalog:',
      '  - not/a/member',
    ].join('\n')
    expect(workspacePatterns(yaml)).toEqual(['packages/*/*', 'apps/*', 'tools/repo-toolchain'])
  })

  it('认不出的成员模式报错，不悄悄漏掉成员', () => {
    expect(() => workspacePatterns('packages:\n  - packages/**\n')).toThrow('不支持的写法')
    expect(() => workspacePatterns("packages:\n  - '!packages/x'\n")).toThrow('不支持的写法')
    expect(() => workspacePatterns('catalog:\n  a: 1\n')).toThrow('没有 packages')
  })

  it('本仓库：成员清单不含示例，且认得测试依赖', () => {
    const config = readTestRunsConfig()
    const members = listTestMembers(ROOT, config.affected.excludeRoots)
    expect(members.map(member => member.path)).toEqual(
      expect.arrayContaining([
        'tools/artifact-builder',
        'tools/dev-flow',
        'tools/product-checks',
        'tools/repo-toolchain',
        'tools/test-runner',
      ]),
    )
    expect(members.some(item => item.path.includes('.legacy'))).toBe(false)
    expect(members.some(item => item.path.startsWith('examples/'))).toBe(false)
    const checks = members.find(item => item.path === 'tools/product-checks')
    expect(checks?.dependencies).toContain('@omne-harness/legal-identity')
    expect(checks?.dependencies).not.toContain('@omne-harness/identity-values')
    const server = members.find(item => item.path === 'apps/harness-server')
    expect(server?.dependencies).toContain('@omne-harness/cli')
    const cli = members.find(item => item.path === 'apps/cli')
    expect(cli?.dependencies).toContain('@omne-harness/sdk')
    expect(listTestMembers(ROOT, []).some(item => item.path.startsWith('examples/'))).toBe(false)
    expect(existsSync(join(ROOT, 'examples'))).toBe(false)
  })

  it('同一份成员清单从真实提交与文件系统读取，脚本和测试依赖一致', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'test-runs-tree-')))
    try {
      mkdirSync(join(root, 'tools', 'fixture'), { recursive: true })
      writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - tools/*\n')
      writeFileSync(
        join(root, 'tools', 'fixture', 'package.json'),
        JSON.stringify({
          name: '@fixture/tool',
          scripts: { test: 'vitest run', delivery: 'node delivery.js' },
          devDependencies: { '@fixture/leaf': 'workspace:*' },
        }),
      )
      execFileSync('git', ['init', '-q', root])
      execFileSync('git', ['-C', root, 'add', '.'])
      execFileSync('git', [
        '-C',
        root,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '-qm',
        'seed',
      ])
      const fromTree = listWorkspaceMembers(fileTree(root), [])
      const fromHead = listWorkspaceMembers(gitTree(root, 'HEAD'), [])
      expect(fromTree).toEqual(fromHead)
      expect(fromHead).toHaveLength(1)
      expect(fromHead[0]?.scripts.delivery).toBe('node delivery.js')
      expect(fromHead[0]?.dependencies).toContain('@fixture/leaf')
      expect(() => gitTree(root, '0'.repeat(40))).toThrow('不存在')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('按脚本名选成员：acceptance 只选有这个脚本的，并带上脚本原文', () => {
    const config = readTestRunsConfig()
    const accepting = listTestMembers(ROOT, config.affected.excludeRoots, 'acceptance')
    expect(
      accepting.some(item => item.path.split('/').some(part => part.endsWith('.legacy'))),
    ).toBe(false)
    expect(accepting.some(item => item.path === 'tools/repo-toolchain')).toBe(false)
  })
})

describe('与回路配置一致', () => {
  it('回路验收传感器的排除根目录与测试运行的排除根目录相同', () => {
    expect(readLoopConfig().sensors.acceptance.excludeRoots).toEqual(
      readTestRunsConfig().affected.excludeRoots,
    )
  })
})

describe('账本根', () => {
  it('测试与验收各放一处；环境变量给了用它，给空串当没给', () => {
    expect(ledgerHome('test', '/repo', {})).toBe(join('/repo/tmp/test-ledger'))
    expect(ledgerHome('acceptance', '/repo', {})).toBe(join('/repo/tmp/acceptance-ledger'))
    expect(ledgerHome('test', '/repo', { OMNE_TEST_LEDGER_HOME: '/x' })).toBe('/x')
    expect(ledgerHome('acceptance', '/repo', { OMNE_TEST_LEDGER_HOME: '/x' })).toBe(
      join('/repo/tmp/acceptance-ledger'),
    )
    expect(ledgerHome('acceptance', '/repo', { OMNE_ACCEPTANCE_LEDGER_HOME: '/y' })).toBe('/y')
    expect(ledgerHome('acceptance', '/repo', { OMNE_ACCEPTANCE_LEDGER_HOME: '' })).toBe(
      join('/repo/tmp/acceptance-ledger'),
    )
  })
})

const CACHE_EMPTY = { env: [], ignoreEnv: [] }

const AFFECTED_EMPTY = {
  excludeRoots: [],
  globalPaths: [],
  readers: [],
  memberDocuments: [],
  memberModels: [],
  pythonPaths: [],
  residentPaths: [],
  residentBuild: [],
}

const WEIGHT = { floor: 0.5, ceiling: 4, readings: 3, minProcessSeconds: 5 }

const POLICY = {
  maxWorkersPerMember: 8,
  reserveCores: 2,
  weight: WEIGHT,
  batchSeconds: 90,
  startupShare: 0.05,
}

describe('并行度', () => {
  const config = parseTestRunsConfig({
    parallel: POLICY,
    affected: AFFECTED_EMPTY,
    ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
    triage: { repeats: 3 },
    cache: CACHE_EMPTY,
  })
  const withTokens = (tokensPerWorker: unknown) =>
    parseTestRunsConfig({
      parallel: { ...POLICY, tokensPerWorker },
      affected: AFFECTED_EMPTY,
      ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
      triage: { repeats: 3 },
      cache: CACHE_EMPTY,
    })

  it('实测权重的上下限、看几次、最短的文件耗时之和原样进配置；缺、下限大于上限、不是正数都报错', () => {
    expect(config.parallel.weight).toEqual(WEIGHT)
    const withWeight = (weight: unknown) => () =>
      parseTestRunsConfig({
        parallel: { ...POLICY, weight },
        affected: AFFECTED_EMPTY,
        ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
        triage: { repeats: 3 },
        cache: CACHE_EMPTY,
      })
    expect(withWeight(undefined)).toThrow('parallel.weight')
    expect(withWeight({ ...WEIGHT, floor: 5 })).toThrow('floor')
    expect(withWeight({ ...WEIGHT, readings: 0 })).toThrow('readings')
    expect(withWeight({ ...WEIGHT, minProcessSeconds: -1 })).toThrow('minProcessSeconds')
  })

  it('一批的目标时长原样进配置；缺、不是正数都报错', () => {
    expect(config.parallel.batchSeconds).toBe(90)
    const withBatch = (batchSeconds: unknown) => () =>
      parseTestRunsConfig({
        parallel: { ...POLICY, batchSeconds },
        affected: AFFECTED_EMPTY,
        ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
        triage: { repeats: 3 },
        cache: CACHE_EMPTY,
      })
    expect(withBatch(undefined)).toThrow('parallel.batchSeconds')
    expect(withBatch(0)).toThrow('parallel.batchSeconds')
  })

  it('启动开销占一批的上限原样进配置；缺、不在 (0, 1] 都报错', () => {
    expect(config.parallel.startupShare).toBe(0.05)
    const withShare = (startupShare: unknown) => () =>
      parseTestRunsConfig({
        parallel: { ...POLICY, startupShare },
        affected: AFFECTED_EMPTY,
        ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
        triage: { repeats: 3 },
        cache: CACHE_EMPTY,
      })
    expect(withShare(undefined)).toThrow('parallel.startupShare')
    expect(withShare(0)).toThrow('parallel.startupShare')
    expect(withShare(1.5)).toThrow('parallel.startupShare')
  })

  it('每个进程要的令牌数：不写时为空表；写了的原样进配置', () => {
    expect(config.parallel.tokensPerWorker).toEqual([])
    const entry = { member: 'apps/a', tier: 'slow', tokens: 1.5, why: '量过' }
    expect(withTokens([entry]).parallel.tokensPerWorker).toEqual([entry])
  })

  it('每个进程要的令牌数：不是 0.5 的倍数、层名不对、成员与层重复、缺来历都报错', () => {
    const entry = { member: 'apps/a', tier: 'slow', tokens: 2, why: '量过' }
    expect(() => withTokens([{ ...entry, tokens: 1.2 }])).toThrow('0.5 的倍数')
    expect(() => withTokens([{ ...entry, tokens: 0 }])).toThrow('tokens')
    expect(() => withTokens([{ ...entry, tier: 'medium' }])).toThrow('tier')
    expect(() => withTokens([entry, { ...entry, tokens: 3 }])).toThrow('重复')
    expect(() => withTokens([{ ...entry, why: '' }])).toThrow('why')
  })

  it('triage.repeats 原样进配置；缺 triage 段、缺这一项或不是正整数时按名字报错', () => {
    expect(config.triage).toEqual({ repeats: 3 })
    const rest = {
      parallel: POLICY,
      affected: AFFECTED_EMPTY,
      ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
      cache: CACHE_EMPTY,
    }
    for (const triage of [undefined, {}, { repeats: 0 }, { repeats: 1.5 }])
      expect(() => parseTestRunsConfig({ ...rest, triage })).toThrow('triage.repeats')
  })

  it('配置缺项或类型不对就报错', () => {
    expect(() => parseTestRunsConfig({})).toThrow()
    expect(() =>
      parseTestRunsConfig({
        parallel: { ...POLICY, maxWorkersPerMember: 0 },
        affected: AFFECTED_EMPTY,
        ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
        triage: { repeats: 3 },
        cache: CACHE_EMPTY,
      }),
    ).toThrow('parallel.maxWorkersPerMember')
    expect(() =>
      parseTestRunsConfig({
        parallel: { memberConcurrency: 2, vitestMaxWorkers: 4 },
        affected: AFFECTED_EMPTY,
        ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
        triage: { repeats: 3 },
        cache: CACHE_EMPTY,
      }),
    ).toThrow('parallel.maxWorkersPerMember')
    expect(() =>
      parseTestRunsConfig({
        parallel: { ...POLICY, reserveCores: -1 },
        affected: AFFECTED_EMPTY,
        ledger: { slowFileSeconds: 10, nearTimeoutRatio: 0.5, top: 5 },
        triage: { repeats: 3 },
        cache: CACHE_EMPTY,
      }),
    ).toThrow('parallel.reserveCores')
  })

  it('仓库里的配置：策略不含任何一台机器的核数，上下限齐全；退役的常数不再出现', () => {
    const { parallel } = readTestRunsConfig()
    expect(parallel.maxWorkersPerMember).toBeGreaterThanOrEqual(1)
    expect(parallel.reserveCores).toBeGreaterThanOrEqual(0)
    const raw = JSON.parse(
      readFileSync(join(ROOT, 'tools/test-runner/test-runs.config.json'), 'utf8'),
    ) as { parallel: Record<string, unknown> }
    for (const retired of [
      'memberDivisor',
      'workerDivisor',
      'minimum',
      'memoryPerWorkerMiB',
      'sampleMs',
      'concurrentRuns',
    ])
      expect(Object.keys(raw.parallel)).not.toContain(retired)
  })
})

const RUNS: MemberRun[] = [
  {
    member: 'packages/core/leaf',
    exitCode: 1,
    wallSeconds: 30.04,
    report: {
      testResults: [
        {
          name: '/repo/packages/core/leaf/tests/a.spec.ts',
          status: 'failed',
          startTime: 1000,
          endTime: 13_000,
          assertionResults: [
            { fullName: 'a 快', status: 'passed', duration: 5 },
            {
              fullName: 'a 慢而且红',
              status: 'failed',
              duration: 11_000,
              failureMessages: ['\nError: Test timed out in 5000ms.\n    at x'],
            },
          ],
        },
        {
          name: '/repo/packages/core/leaf/tests/b.spec.ts',
          status: 'failed',
          startTime: 1000,
          endTime: 1500,
          message: 'SyntaxError: 加载不了',
          assertionResults: [],
        },
      ],
    },
  },
  {
    member: 'packages/core/mid',
    exitCode: 0,
    wallSeconds: 4,
    report: {
      testResults: [
        {
          name: '/repo/packages/core/mid/tests/c.spec.ts',
          status: 'passed',
          startTime: 0,
          endTime: 2000,
          assertionResults: [
            { fullName: 'c', status: 'passed', duration: 1500 },
            { fullName: 'c 不设时限', status: 'passed', duration: 9000 },
          ],
        },
      ],
    },
    timing: {
      files: [
        {
          file: '/repo/packages/core/mid/tests/c.spec.ts',
          collectSeconds: 0.8,
          tests: [
            { fullName: 'c', timeoutSeconds: 2, tags: [] },
            { fullName: 'c', timeoutSeconds: 60, tags: [] },
            { fullName: 'c 不设时限', timeoutSeconds: 0, tags: ['slow'] },
          ],
        },
      ],
    },
  },
  { member: 'apps/top', exitCode: 137, wallSeconds: 1 },
]

describe('耗时账本', () => {
  const ledger = buildLedger(RUNS, '/repo', 0.5)

  it('成员一级：文件数、用例数、失败数、文件耗时之和；有计时报告的另记导入耗时之和', () => {
    expect(ledger.members[0]).toEqual({
      member: 'packages/core/leaf',
      exitCode: 1,
      wallSeconds: 30,
      files: 2,
      tests: 2,
      skipped: 0,
      failed: 1,
      fileSeconds: 12.5,
    })
    expect(ledger.members[1]?.collectSeconds).toBe(0.8)
  })

  it('文件按耗时从大到小，路径相对仓库根；有计时报告的文件带导入耗时', () => {
    expect(ledger.files.map(item => [item.file, item.seconds, item.collectSeconds])).toEqual([
      ['packages/core/leaf/tests/a.spec.ts', 12, undefined],
      ['packages/core/mid/tests/c.spec.ts', 2, 0.8],
      ['packages/core/leaf/tests/b.spec.ts', 0.5, undefined],
    ])
  })

  it('耗时达到自身时限一半的用例列入账本，按占时限的比例排；同名取第一条的时限；时限 0 不列；拿不到时限按 5 秒并标明', () => {
    expect(
      ledger.nearTimeout.map(item => [
        item.test,
        item.seconds,
        item.timeoutSeconds,
        item.timeoutAssumed,
      ]),
    ).toEqual([
      ['a 慢而且红', 11, 5, true],
      ['c', 1.5, 2, false],
    ])
  })

  it('失败分三种：用例失败、文件级失败、成员没出报告', () => {
    expect(ledger.failures).toEqual([
      {
        member: 'packages/core/leaf',
        file: 'packages/core/leaf/tests/a.spec.ts',
        test: 'a 慢而且红',
        message: 'Error: Test timed out in 5000ms.',
      },
      {
        member: 'packages/core/leaf',
        file: 'packages/core/leaf/tests/b.spec.ts',
        message: 'SyntaxError: 加载不了',
      },
      { member: 'apps/top', message: '退出码 137，没有产出报告' },
    ])
  })

  it('跳过、待写与被层过滤掉的用例不计入「用例」，另计「没跑」', () => {
    const filtered = buildLedger(
      [
        {
          member: 'packages/core/mid',
          exitCode: 0,
          wallSeconds: 2,
          report: {
            testResults: [
              {
                name: '/repo/packages/core/mid/tests/d.spec.ts',
                status: 'passed',
                startTime: 0,
                endTime: 10,
                assertionResults: [
                  { fullName: '跑了', status: 'passed', duration: 10 },
                  { fullName: '被滤掉', status: 'skipped', duration: 0 },
                  { fullName: '待写', status: 'todo', duration: 0 },
                ],
              },
            ],
          },
        },
      ],
      '/repo',
      0.5,
    )
    expect(filtered.members[0]).toMatchObject({ tests: 1, skipped: 2 })
    expect(filtered.files[0]?.tests).toBe(1)
    expect(
      ledgerSummary(filtered, {
        wallSeconds: 2,
        slowFileSeconds: 10,
        nearTimeoutRatio: 0.5,
        top: 2,
        runDir: '/out',
      })[0],
    ).toContain('1 个成员、1 个文件、1 条用例（另有 2 条没跑），墙钟 2 秒；全部通过')
  })

  it('归层漂移：快层超出的文件、快层贴线的用例、全归慢层却其实很快的文件', () => {
    const file = (
      name: string,
      results: [string, number][],
      slow: string[],
      timeouts: Readonly<Record<string, number>> = {},
    ) => ({
      result: {
        name: `/repo/packages/core/x/tests/${name}`,
        status: 'passed',
        startTime: 0,
        endTime: results.reduce((sum, [, ms]) => sum + ms, 0),
        assertionResults: results.map(([fullName, duration]) => ({
          fullName,
          status: 'passed',
          duration,
        })),
      },
      timing: {
        file: `/repo/packages/core/x/tests/${name}`,
        collectSeconds: 0.1,
        tests: results.map(([fullName]) => ({
          fullName,
          timeoutSeconds: timeouts[fullName] ?? (slow.includes(fullName) ? 120 : 5),
          tags: slow.includes(fullName) ? ['slow'] : [],
        })),
      },
    })
    const files = [
      file(
        'heavy.spec.ts',
        [
          ['重 1', 6_000],
          ['重 2', 6_000],
        ],
        [],
      ),
      file(
        'edge.spec.ts',
        [
          ['贴线', 3_000],
          ['快', 10],
        ],
        [],
      ),
      file('loose.spec.ts', [['自带宽时限', 3_000]], [], { 自带宽时限: 30 }),
      file('needless.spec.ts', [['其实很快', 200]], ['其实很快']),
      file(
        'borderline.spec.ts',
        [
          ['略慢 1', 2_000],
          ['略慢 2', 4_000],
        ],
        ['略慢 1', '略慢 2'],
      ),
      file('real-slow.spec.ts', [['真慢', 70_000]], ['真慢']),
    ]
    const drift = buildLedger(
      [
        {
          member: 'packages/core/x',
          exitCode: 0,
          wallSeconds: 90,
          report: { testResults: files.map(item => item.result) },
          timing: { files: files.map(item => item.timing) },
        },
      ],
      '/repo',
      0.5,
    )
    expect(drift.nearTimeout.map(test => [test.test, test.slow])).toEqual([
      ['重 1', false],
      ['重 2', false],
      ['贴线', false],
      ['真慢', true],
    ])
    expect(drift.fastOverBudget.map(test => test.test)).toEqual([
      '重 1',
      '重 2',
      '贴线',
      '自带宽时限',
    ])
    const lines = ledgerSummary(drift, {
      wallSeconds: 90,
      slowFileSeconds: 10,
      nearTimeoutRatio: 0.5,
      top: 5,
      runDir: '/out',
    })
    expect(lines).toContain(
      '归层：快层用例合计超过 10 秒的文件 1 个、快层里超过单条预算（2.5 秒）的用例 4 条；全归慢层、却每条不到 1.25 秒且整份不到 5 秒的文件 1 个',
    )
    expect(lines).toContain('  快层超出的文件：packages/core/x/tests/heavy.spec.ts 12 秒')
    expect(lines).toContain('  慢层里很快的文件：packages/core/x/tests/needless.spec.ts 0.2 秒')
  })

  it('有报告、退出码非零、却没有失败的用例或文件：单列一条，不当作通过', () => {
    const typecheckOnly = buildLedger([{ ...RUNS[1]!, exitCode: 1 }], '/repo', 0.5)
    expect(typecheckOnly.failures).toHaveLength(1)
    expect(typecheckOnly.failures[0]?.message).toContain('报告里没有失败的用例或文件')
  })

  it('摘要说清总数、失败、最慢的成员、超线的文件、导入最多的成员与贴着时限的用例', () => {
    const summary = ledgerSummary(ledger, {
      wallSeconds: 31.2,
      slowFileSeconds: 10,
      nearTimeoutRatio: 0.5,
      top: 2,
      runDir: '/out',
    }).join('\n')
    expect(summary).toContain('3 个成员、3 个文件、4 条用例，墙钟 31 秒；2 个成员未通过，失败 3 处')
    expect(summary).toContain('✗ packages/core/leaf/tests/a.spec.ts › a 慢而且红')
    expect(summary).toContain('最慢的成员：packages/core/leaf 30 秒、packages/core/mid 4 秒')
    expect(summary).toContain('超过 10 秒的文件 1 个：packages/core/leaf/tests/a.spec.ts 12 秒')
    expect(summary).toContain('导入耗时（各文件累计）最多的成员：packages/core/mid 1 秒')
    expect(summary).toContain(
      '贴着时限（耗时 ≥ 自身时限 × 0.5）的用例 2 条（其中 1 条没拿到时限，按 vitest 默认 5 秒算）：' +
        'packages/core/leaf/tests/a.spec.ts › a 慢而且红 11／5 秒；packages/core/mid/tests/c.spec.ts › c 1.5／2 秒',
    )
  })

  it('全过时摘要写「全部通过」；没有计时报告时不写导入一行', () => {
    const { timing: _timing, ...withoutTiming } = RUNS[1]!
    const green = buildLedger([withoutTiming], '/repo', 0.9)
    const summary = ledgerSummary(green, {
      wallSeconds: 4,
      slowFileSeconds: 10,
      nearTimeoutRatio: 0.9,
      top: 2,
      runDir: '/out',
    })
    expect(summary[0]).toContain('全部通过')
    expect(summary).toContain(
      '贴着时限（耗时 ≥ 自身时限 × 0.9）的用例 1 条（其中 1 条没拿到时限，按 vitest 默认 5 秒算）：packages/core/mid/tests/c.spec.ts › c 不设时限 9／5 秒',
    )
    expect(summary.some(line => line.startsWith('导入耗时'))).toBe(false)
  })
})

describe('计时报告器（真起一次 vitest）', { timeout: 60_000 }, () => {
  it('每个文件写导入耗时；每条用例写与 JSON 报告同一拼法的全名、解析后的时限与标签', () => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'timing-reporter-')))
    try {
      writeFileSync(
        join(project, 'x.spec.ts'),
        [
          "describe('外层', () => {",
          "  describe('里层', () => {",
          "    test('带时限', { timeout: 1234 }, () => {})",
          '  })',
          "  test('默认时限', () => {})",
          '})',
          "test('顶层', () => {})",
        ].join('\n'),
      )
      const timingPath = join(project, 'timing.json')
      writeFileSync(
        join(project, 'vitest.config.mjs'),
        `export default { test: { reporters: [[${JSON.stringify(TIMING_REPORTER)}, { outputFile: ${JSON.stringify(timingPath)} }]] } }\n`,
      )
      const ran = spawnSync(process.execPath, [VITEST, 'run', '--root', project, '--globals'], {
        cwd: project,
        encoding: 'utf8',
      })
      expect(ran.status, `${ran.stdout}${ran.stderr}`).toBe(0)
      const timing = JSON.parse(readFileSync(timingPath, 'utf8')) as TimingReport
      expect(timing.files).toHaveLength(1)
      expect(timing.files[0]?.file).toBe(join(project, 'x.spec.ts').split(sep).join('/'))
      expect(timing.files[0]?.collectSeconds).toBeGreaterThanOrEqual(0)
      expect(timing.files[0]?.tests).toEqual([
        { fullName: '外层 里层 带时限', timeoutSeconds: 1.234, tags: [] },
        { fullName: '外层 默认时限', timeoutSeconds: 5, tags: [] },
        { fullName: '顶层', timeoutSeconds: 5, tags: [] },
      ])
    } finally {
      rmSync(project, { recursive: true, force: true })
    }
  })
})

describe('失败归因', () => {
  it('全过、全不过、有过有不过各归其类；有一次没跑到就不下结论', () => {
    expect(classify(['passed', 'passed', 'passed'])).toBe('passes-alone')
    expect(classify(['failed', 'failed', 'failed'])).toBe('fails-alone')
    expect(classify(['passed', 'failed', 'passed'])).toBe('unstable-alone')
    expect(classify(['passed', 'not-run', 'passed'])).toBe('not-isolated')
    expect(classify([])).toBe('not-isolated')
  })

  it('用例名转义并加锚：只选中这一条，不选中以它为前缀的', () => {
    const pattern = new RegExp(namePattern('解析 a.b (x|y) [1] $HOME'))
    expect(pattern.test('解析 a.b (x|y) [1] $HOME')).toBe(true)
    expect(pattern.test('解析 a.b (x|y) [1] $HOME 再多一点')).toBe(false)
    expect(pattern.test('解析 aXb (x|y) [1] $HOME')).toBe(false)
  })

  const report = (status: string) => ({
    testResults: [
      {
        name: '/repo/a.spec.ts',
        status: status === 'failed' ? 'failed' : 'passed',
        startTime: 0,
        endTime: 1,
        assertionResults: [
          { fullName: '目标', status },
          { fullName: '旁的', status: 'skipped' },
        ],
      },
    ],
  })

  it('单条重跑：看报告里这条用例自己的状态', () => {
    expect(outcomeOf(report('passed'), 0, '目标')).toBe('passed')
    expect(outcomeOf(report('failed'), 1, '目标')).toBe('failed')
  })

  it('名字没选中（被跳过或不在报告里）与没有报告都算没跑到', () => {
    expect(outcomeOf(report('passed'), 0, '旁的')).toBe('not-run')
    expect(outcomeOf(report('passed'), 0, '不存在')).toBe('not-run')
    expect(outcomeOf(undefined, 1, '目标')).toBe('not-run')
  })

  it('整个文件重跑：退出码为零且文件通过才算过', () => {
    expect(outcomeOf(report('passed'), 0, undefined)).toBe('passed')
    expect(outcomeOf(report('passed'), 1, undefined)).toBe('failed')
    expect(outcomeOf(report('failed'), 1, undefined)).toBe('failed')
  })

  it('摘要对「隔离稳定通过」不下「是机器的问题」的结论', () => {
    const summary = triageSummary(
      [
        {
          member: 'm',
          file: 'm/tests/a.spec.ts',
          test: '超时的',
          message: '',
          outcomes: ['passed', 'passed', 'passed'],
          class: 'passes-alone',
          wholeFile: 'passed',
        },
        {
          member: 'm',
          file: 'm/tests/a.spec.ts',
          test: '写错的',
          message: '',
          outcomes: ['failed', 'failed', 'failed'],
          class: 'fails-alone',
        },
      ],
      '/out/triage',
    ).join('\n')
    expect(summary).toContain('隔离仍失败')
    expect(summary).toContain('m/tests/a.spec.ts › 写错的：不过、不过、不过')
    expect(summary).toContain('m/tests/a.spec.ts › 超时的：过、过、过；整个文件单独跑：过')
    expect(summary).toContain('本工具不区分是哪一种')
    expect(summary.indexOf('隔离仍失败')).toBeLessThan(summary.indexOf('隔离稳定通过'))
  })
})
