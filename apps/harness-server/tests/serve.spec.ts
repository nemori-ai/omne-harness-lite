import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { stubPlugin } from '../src/cordis.ts'
import { agentJournalCombination } from '../src/rows/agent-journal/config.ts'
import { serveProfile } from '../src/profile.ts'
import type { S0Record } from '../src/run.ts'
import { rowIds } from '../src/s0/rows.ts'
import { identityClock } from '../src/entry/identity-clock.ts'
import type { EntryObjectModule } from '../src/types.ts'
import { serveOnce, type ServeRun } from './fixtures/serve/harness.ts'
import { freePort, operatorLayer } from './r9/support.ts'
import { RELEASE_TREE_TEST_MS } from './support/readiness.ts'
import { RELEASE_ROWS } from './support/release-rows.ts'
// Loads the plugins of every release row with this file, so the first test measures the tree and not their import.
import './support/release-plugins.ts'
import {
  failingEntryObject,
  fixturePlugins,
  fixtureRuntimeContextTrust,
  fixtureStorageHost,
  onceProbe,
  storageEvents,
  syntheticRow,
} from './fixtures/serve/index.ts'

const memberDir = fileURLToPath(new URL('..', import.meta.url))
type Row = { id: string; plugin: string; config?: unknown }
const release = JSON.parse(
  readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
) as { rows: Row[] }

function withTelemetry(layer: unknown): unknown {
  const { ops } = layer as { ops: unknown[] }
  return {
    ops: [
      ...ops,
      {
        kind: 'replace',
        id: 'telemetry',
        config: {
          implementation: 'node',
          outlet: { kind: 'stdout' },
          budgets: {
            maxRecordBytes: 65_536,
            maxQueueItems: 1024,
            maxQueueBytes: 1_048_576,
            maxOpenSegments: 16,
            maxLogTextLength: 4096,
            summaryIntervalMs: 1000,
          },
        },
      },
    ],
  }
}

const tree = (rows: readonly Row[]) => ({
  rows: rows.map(row => ({ id: row.id, plugin: row.plugin, config: row.config ?? {} })),
})
const ids = (records: readonly S0Record[]) => records.map(record => record['id'])
const seq = (run: ServeRun, action: string, row?: string) =>
  run
    .of('shutdown-step')
    .filter(r => r['action'] === action && (row === undefined || r['row'] === row))
    .map(r => r['seq'] as number)

beforeEach(() => {
  storageEvents.length = 0
})

async function releaseOperator(): Promise<unknown> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'serve-release-')))
  scratches.push(base)
  return withTelemetry(
    operatorLayer({ storageRoot: join(base, 'storage'), port: await freePort() }),
  )
}
const scratches: string[] = []
afterEach(() => {
  for (const base of scratches.splice(0)) rmSync(base, { recursive: true, force: true })
})

describe('serve: the release tree of doubles', { timeout: RELEASE_TREE_TEST_MS }, () => {
  it('the release tree of real rows and one double loads, accepts, stops on request and exits 0', async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'serve-release-')))
    try {
      const port = await freePort()
      const run = await serveOnce({
        distribution: release,
        operator: withTelemetry(operatorLayer({ storageRoot: join(base, 'storage'), port })),
        shutdownDeadlineMs: 5000,
      })
      expect(run.result.exitCode).toBe(0)
      expect(ids(run.of('tree'))).toEqual([
        ...rowIds,
        'general-purpose',
        'coding',
        'deep-research',
        'office-files',
        'work',
        'goal',
        'guardian',
        'im',
        'long-run',
      ])
      const implementations = new Map(run.of('tree').map(r => [r['id'], r['implementation']]))
      expect(
        [...implementations]
          .filter(([, kind]) => kind !== 's0-double')
          .map(([id, kind]) => `${String(id)}:${String(kind)}`),
      ).toEqual([
        'telemetry:real',
        'storage:real',
        'identity:real',
        'authorization:real',
        'session-storage:real',
        'session-input-sources:real',
        'action-reviewer:real',
        'session-before-intake:real',
        'session-history-index:real',
        'session-history-meaning:real',
        'session-search:real',
        'dynamis:real',
        'asset-categories:real',
        'tenant-assets:real',
        'governance:real',
        'calendar:real',
        'schedule:real',
        'notification:real',
        'calendar-notification:real',
        'schedule-notification:real',
        'dispatch-notification:real',
        'canvas-notification:real',
        'mcp-notification:real',
        'media-storage-sql:real',
        'media-image:real',
        'media:real',
        'media-storage-local:real',
        'work-unit:real',
        'media-sweep:real',
        'media-intake:real',
        'media-model-source:real',
        'media-model-store:real',
        'media-tool-store:real',
        'web-search:real',
        'media-converters:real',
        'media-engine-transcribe:real',
        'media-engine-pdf:real',
        'workspace:real',
        'usage:real',
        'usage-adapters:real',
        'session-provider:real',
        'session-ad02:real',
        'session-ad03:real',
        'session-ad04:real',
        'session-ad05:real',
        'session-ad06:real',
        'session-ad09:real',
        'session-ad10:real',
        'session-ad12:real',
        'session-ad14:real',
        'session-call-control:real',
        'session-ad15:real',
        'session-handoff:real',
        'session-conditions:real',
        'agent-journal:real',
        'agent-adoptions:real',
        'agent-loops:real',
        'adoption-sources:real',
        'agent-model-selection:real',
        'agent-cards:real',
        'agent-host:real',
        'agent-instances:real',
        'model-host:real',
        'model-instances:real',
        'model-tokenizers:real',
        'model-profiles:real',
        'model-request-preparation:real',
        'model-credential:real',
        'secret-custody:real',
        'settings:real',
        'model-records:real',
        'tool-records:real',
        'tool-body-sweep:real',
        'tool-entry-sources:real',
        'slash-command:real',
        'mcp-storage-sql:real',
        'mcp:real',
        'tool-bindings:real',
        'skills:real',
        'skill-command-source:real',
        'prompt-command-source:real',
        'tool-runtime:real',
        'tool-executor:real',
        'tool-host:real',
        'tool-residency:real',
        'tool-instances:real',
        'tool-environments:real',
        'execution-environment:real',
        'execution-files:real',
        'execution-command:real',
        'execution-program:real',
        'execution-sandbox:real',
        'execution-host:real',
        'request-context:real',
        'agent-context:real',
        'context-compaction:real',
        'loop-extension:real',
        'runtime-context:real',
        'runtime-context-tenant-scope:real',
        'session-intake-budget:real',
        'session-handoffs:real',
        'workspace-outside-files:real',
        'session-observation:real',
        'dispatch:real',
        'dispatch-session:real',
        'dispatch-tool:real',
        'schedule-session:real',
        'notification-session:real',
        'model-tools:real',
        'model-tools-session:real',
        'tool-outcomes-session:real',
        'system-extensions:real',
        'session-others-changed:real',
        'workspace-copies:real',
        'canvas:real',
        'session-canvas:real',
        'media-canvas:real',
        'drb:real',
        'drb-session:real',
        'drb-resources:real',
        'drb-notification:real',
        'live:real',
        'server-entry:real',
        'identity-access:real',
        'session-access:real',
        'assets-access:real',
        'human-intervention-access:real',
        'session-diagnostics-access:real',
        'slash-command-access:real',
        'mcp-access:real',
        'calendar-access:real',
        'schedule-access:real',
        'notification-access:real',
        'drb-access:real',
        'live-access:real',
        'media-access:real',
        'workspace-access:real',
        'tool-access:real',
        'model-access:real',
        'usage-access:real',
        'canvas-access:real',
        'browser-access:real',
        'computer-access:real',
        'agent-access:real',
        'interface-access:real',
        'plugin-access:real',
        'plugin-host:real',
        'plugin-notification:real',
        'plugin-outbound:real',
        'plugin-server:real',
        'plugin-storage:real',
        'page-bundle-access:real',
        'general-purpose:real',
        'coding:real',
        'deep-research:real',
        'office-files:real',
        'work:real',
        'goal:real',
        'guardian:real',
        'im:real',
        'long-run:real',
      ])
      expect(run.of('row-state').every(r => r['state'] === 'ACTIVE')).toBe(true)
      expect(run.startup).toMatchObject({
        profile: 'real',
        scope: 'serving',
        accepting: true,
        outcome: 'ready',
        enabledRows: RELEASE_ROWS.real + 1,
        barrierCalls: 1,
        implementations: RELEASE_ROWS,
      })
      expect(run.of('shutdown-result')[0]).toMatchObject({ overall: 'settled' })
      expect(run.stderr).toEqual(['serve: stop requested: test: startup seen'])
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it.each([
    ['notification', 'notificationRow'],
    ['canvas', 'canvasRow'],
  ])(
    'the release gives the %s row no policy; without one from the operator the tree is not ready and the log names the policy',
    async (id, plugin) => {
      expect(release.rows.find(r => r.id === id)).toEqual({ id, plugin, config: {} })
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'serve-release-')))
      try {
        const { ops } = withTelemetry(
          operatorLayer({ storageRoot: join(base, 'storage'), port: await freePort() }),
        ) as { ops: { id: string }[] }
        const run = await serveOnce({
          distribution: release,
          operator: { ops: ops.filter(op => op.id !== id) },
          shutdownDeadlineMs: 5000,
        })
        expect(run.result).toMatchObject({ exitCode: 3, accepting: false })
        const said = run.records
          .filter(r => r['component'] === id && r['level'] === 'error')
          .map(r => String((r['fields'] as { text?: unknown }).text))
        expect(said.join('\n')).toMatch(/invalid config[^]*at policy/)
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    },
  )

  it.each([
    ['agent-journal', 'agentJournalRow'],
    ['session-handoff', 'sessionHandoffRow'],
  ])(
    'the release gives %s the combination version alone; the row takes the digest from the catalog',
    (id, plugin) => {
      const row = release.rows.find(r => r.id === id)
      const { combinationVersion } = agentJournalCombination()
      expect(row).toMatchObject({ plugin })
      expect(row?.config).toEqual({ combinationVersion })
    },
  )

  it('a provider is asked to stop after the rows that need it, whatever phase each declares; the entry row is first', async () => {
    const run = await serveOnce({
      distribution: release,
      operator: await releaseOperator(),
      shutdownDeadlineMs: 5000,
    })
    expect(run.result.exitCode).toBe(0)
    const stops = run
      .of('shutdown-step')
      .filter(r => r['action'] === 'stop-call')
      .map(r => String(r['row']))
    const before = (first: string, then: string) =>
      expect([first, then, stops.indexOf(first) < stops.indexOf(then)]).toEqual([first, then, true])
    // The three places where the order of the phases ran against the dependencies.
    before('dispatch-session', 'session-provider')
    before('goal', 'session-provider')
    before('goal', 'model-host')
    expect(stops[0]).toBe('server-entry')
    expect(stops.at(-1)).toBe('storage')
    // The live tree has edges no manifest declares: the injections of child fibers. They are told once.
    const undeclared = run.of('row-edges')[0]?.['undeclared']
    expect(Array.isArray(undeclared) && undeclared.length > 0).toBe(true)
  })

  it('only s0.assemblyLifecycle carries the s0. prefix', async () => {
    const run = await serveOnce({ distribution: release, operator: await releaseOperator() })
    const profile = serveProfile()
    const names = new Set<string>()
    for (const manifest of profile.stubManifests.values()) {
      for (const name of [...manifest.provides, ...manifest.injects]) names.add(name)
    }
    for (const visible of profile.visibility.values()) for (const name of visible) names.add(name)
    for (const record of run.of('tree')) {
      for (const name of (record['visible'] as string[] | undefined) ?? []) names.add(name)
    }
    for (const record of run.of('entry-object')) names.add(record['name'] as string)
    const prefixed = [...names].filter(name => name.startsWith('s0.'))
    expect(prefixed).toEqual(['s0.assemblyLifecycle'])
  })

  it('placeholders are s0-double, the lifecycle is real, no value is printed', async () => {
    const run = await serveOnce({ distribution: release, operator: await releaseOperator() })
    const entries = run.of('entry-object')
    expect(entries.find(r => r['name'] === 's0.assemblyLifecycle')).toEqual({
      kind: 'entry-object',
      name: 's0.assemblyLifecycle',
      implementation: 'real',
      trusted: false,
    })
    expect(entries.find(r => r['name'] === 'principalIssuer')).toEqual({
      kind: 'entry-object',
      name: 'principalIssuer',
      implementation: 'real',
      trusted: true,
    })
    expect(entries.map(r => r['name'])).not.toContain('storage')
    for (const record of run.records) expect(Object.keys(record)).not.toContain('value')
  })

  it('an export of ./cordis without a declaration is unknown-plugin: exit 2', async () => {
    const run = await serveOnce({
      distribution: tree([{ id: 'storage', plugin: 'bare' }]),
      plugins: { stubPlugin, bare: { apply() {} } },
    })
    expect(run.result.exitCode).toBe(2)
    expect(run.stderr.join('\n')).toContain('unknown-plugin')
    expect(run.of('row-state')).toEqual([])
  })
})

describe('serve: fixture rows', () => {
  it('the fixture storage row replaces the double, the identity double is ACTIVE, shutdown is ordered', async () => {
    const run = await serveOnce({
      distribution: tree([
        { id: 'storage', plugin: 'fixtureStorage' },
        { id: 'identity', plugin: 'stubPlugin' },
      ]),
      plugins: fixturePlugins,
      entryObjects: [fixtureStorageHost()],
    })
    expect(run.result.exitCode).toBe(0)
    expect(run.tree('storage')).toMatchObject({ plugin: 'fixtureStorage', implementation: 'real' })
    expect(run.state('identity')).toMatchObject({ state: 'ACTIVE' })
    expect(run.startup).toMatchObject({
      accepting: true,
      startedRows: ['storage'],
      implementations: { real: 1, 'contract-double': 0, 's0-double': 1 },
    })
    expect(run.of('entry-object').find(r => r['name'] === 'storageHost')).toMatchObject({
      implementation: 'real',
      trusted: true,
    })
    const report = run.of('shutdown-result')[0]!
    expect(report).toMatchObject({
      overall: 'settled',
      outcomes: [{ row: 'storage', phase: 'storage', result: { kind: 'settled' } }],
    })
    expect(seq(run, 'report-fixed')[0]).toBeLessThan(seq(run, 'report-settled-call', 'storage')[0]!)
    expect(storageEvents).toEqual(['start', 'close:assembly', 'report-settled'])
  })

  it('without the fixture row the identity double stays PENDING and names storage', async () => {
    const run = await serveOnce({
      distribution: tree([{ id: 'identity', plugin: 'stubPlugin' }]),
      plugins: fixturePlugins,
    })
    expect(run.result.exitCode).toBe(4)
    expect(run.state('identity')).toMatchObject({ state: 'PENDING', missing: ['storage'] })
    expect(run.startup).toMatchObject({ accepting: false, outcome: 'pending', barrierCalls: 0 })
  })

  it('a real consumer whose provider the operator disabled is PENDING with the key, and gets no placeholder', async () => {
    const run = await serveOnce({
      distribution: tree([
        { id: 'storage', plugin: 'fixtureStorage' },
        { id: 'identity', plugin: 'fixtureIdentity' },
      ]),
      operator: { ops: [{ kind: 'disable', id: 'storage' }] },
      plugins: fixturePlugins,
      entryObjects: [fixtureStorageHost(), identityClock],
    })
    expect(run.result.exitCode).toBe(4)
    expect(run.tree('storage')).toMatchObject({ disabled: true, source: 'operator' })
    expect(run.state('identity')).toMatchObject({ state: 'PENDING', missing: ['storage'] })
    expect(run.of('entry-object').map(r => r['name'])).not.toContain('storage')
    expect(run.startup['appliedRows']).toEqual([])
  })

  it('a real row that injects an entry-object name the registry lacks is PENDING, with the module it is ACTIVE', async () => {
    const rows = tree([{ id: 'runtime-context', plugin: 'fixtureRuntimeContext' }])
    const without = await serveOnce({
      distribution: rows,
      plugins: fixturePlugins,
      entryObjects: [],
    })
    expect(without.result.exitCode).toBe(4)
    expect(without.state('runtime-context')).toMatchObject({
      state: 'PENDING',
      missing: ['runtimeContextTrust'],
    })
    expect(without.of('entry-object').map(r => r['name'])).not.toContain('runtimeContextTrust')

    const withModule = await serveOnce({
      distribution: rows,
      plugins: fixturePlugins,
      entryObjects: [fixtureRuntimeContextTrust],
    })
    expect(withModule.result.exitCode).toBe(0)
    expect(withModule.state('runtime-context')).toMatchObject({ state: 'ACTIVE' })
    expect(withModule.tree('runtime-context')).toMatchObject({ implementation: 'contract-double' })
    expect(withModule.of('entry-object')).toContainEqual({
      kind: 'entry-object',
      name: 'runtimeContextTrust',
      implementation: 'real',
      trusted: true,
    })
    expect(withModule.startup['implementations']).toEqual({
      real: 0,
      'contract-double': 1,
      's0-double': 0,
    })
  })

  it('a new row joins with one entry in the plugin table and one row in the distribution', async () => {
    const run = await serveOnce({
      distribution: tree([
        { id: 'storage', plugin: 'fixtureStorage' },
        { id: 'identity', plugin: 'fixtureIdentity' },
        { id: 'authorization', plugin: 'stubPlugin' },
      ]),
      plugins: {
        stubPlugin,
        fixtureStorage: fixturePlugins.fixtureStorage,
        fixtureIdentity: fixturePlugins.fixtureIdentity,
      },
      entryObjects: [fixtureStorageHost(), identityClock],
    })
    expect(run.result.exitCode).toBe(0)
    expect(run.tree('identity')).toMatchObject({
      plugin: 'fixtureIdentity',
      implementation: 'real',
    })
    expect(run.state('authorization')).toMatchObject({ state: 'ACTIVE' })
  })
})

describe('serve: checks before loading', () => {
  it('a real row that depends on a double provider is refused, exit 2, zero plugin bodies', async () => {
    const run = await serveOnce({
      distribution: tree([
        { id: 'storage', plugin: 'stubPlugin' },
        { id: 'identity', plugin: 'fixtureIdentity' },
      ]),
      plugins: fixturePlugins,
    })
    expect(run.result.exitCode).toBe(2)
    expect(run.stderr.join('\n')).toMatch(/identity.*storage.*s0-double/)
    expect(run.result.appliedRows).toEqual([])
    expect(run.of('row-state')).toEqual([])
  })

  it('a real export bound to another row id is refused, exit 2', async () => {
    const run = await serveOnce({
      distribution: tree([{ id: 'storage', plugin: 'fixtureIdentity' }]),
      plugins: fixturePlugins,
    })
    expect(run.result.exitCode).toBe(2)
    expect(run.stderr.join('\n')).toMatch(/fixtureIdentity.*identity.*storage/)
    expect(run.result.appliedRows).toEqual([])
  })

  it('via without a registering entry object is refused, exit 2', async () => {
    const rows = tree([{ id: 'storage', plugin: 'fixtureStorage' }])
    const absent = await serveOnce({
      distribution: rows,
      plugins: fixturePlugins,
      entryObjects: [],
    })
    expect(absent.result.exitCode).toBe(2)
    expect(absent.stderr.join('\n')).toMatch(/storage.*storageHost/)

    const notRegistering: EntryObjectModule = { ...fixtureStorageHost(), registersFor: [] }
    const unlisted = await serveOnce({
      distribution: rows,
      plugins: fixturePlugins,
      entryObjects: [notRegistering],
    })
    expect(unlisted.result.exitCode).toBe(2)
    expect(unlisted.result.appliedRows).toEqual([])
  })

  it('two modules with one name are refused, exit 2', async () => {
    const run = await serveOnce({
      distribution: tree([{ id: 'runtime-context', plugin: 'fixtureRuntimeContext' }]),
      plugins: fixturePlugins,
      entryObjects: [fixtureRuntimeContextTrust, fixtureRuntimeContextTrust],
    })
    expect(run.result.exitCode).toBe(2)
    expect(run.stderr.join('\n')).toContain('runtimeContextTrust')
  })

  it('an install that throws: exit 3, one stderr line, no row loads, the message stays off stdout', async () => {
    const run = await serveOnce({
      distribution: tree([{ id: 'runtime-context', plugin: 'fixtureRuntimeContext' }]),
      plugins: fixturePlugins,
      entryObjects: [failingEntryObject('runtimeContextTrust', 'secret-detail-7')],
    })
    expect(run.result.exitCode).toBe(3)
    expect(run.stderr).toContain('serve: entry-object runtimeContextTrust: install failed')
    expect(run.of('row-state')).toEqual([])
    expect(run.of('startup-result')).toEqual([])
    expect(run.result.appliedRows).toEqual([])
    expect(JSON.stringify(run.records)).not.toContain('secret-detail-7')
  })

  it('once shares one object per key, and a second create for the same key fails the install', async () => {
    const rows = tree([{ id: 'runtime-context', plugin: 'fixtureRuntimeContext' }])
    const same: unknown[] = []
    const ok = await serveOnce({
      distribution: rows,
      plugins: fixturePlugins,
      entryObjects: [onceProbe('runtimeContextTrust', 'same', same)],
    })
    expect(ok.result.exitCode).toBe(0)
    expect(same).toHaveLength(2)
    expect(same[0]).toBe(same[1])

    const different: unknown[] = []
    const bad = await serveOnce({
      distribution: rows,
      plugins: fixturePlugins,
      entryObjects: [onceProbe('runtimeContextTrust', 'different', different)],
    })
    expect(bad.result.exitCode).toBe(3)
    expect(different).toHaveLength(1)
  })
})

describe('serve: the order of start and stop with fixture rows', () => {
  it('a row starts after what it needs and the entry row last, stop runs the reverse, the report is fixed before assemblyReportSettled', async () => {
    const log: string[] = []
    const run = await serveOnce({
      distribution: tree([
        { id: 'fx-entry', plugin: 'fxEntry' },
        { id: 'fx-composition', plugin: 'fxComposition' },
        { id: 'fx-business', plugin: 'fxBusiness' },
        { id: 'storage', plugin: 'fixtureStorage' },
      ]),
      plugins: {
        stubPlugin,
        fixtureStorage: fixturePlugins.fixtureStorage,
        fxEntry: syntheticRow({ id: 'fx-entry', phase: 'entry', log }),
        fxBusiness: syntheticRow({
          id: 'fx-business',
          phase: 'business',
          log,
          injects: ['fxComposed'],
        }),
        fxComposition: syntheticRow({
          id: 'fx-composition',
          phase: 'composition',
          log,
          provides: ['fxComposed'],
        }),
      },
      entryObjects: [fixtureStorageHost()],
    })
    expect(run.result.exitCode).toBe(0)
    // The storage row and the fixture rows need nothing of each other here: they start and stop side by side.
    expect([...(run.startup['startedRows'] as string[])].sort()).toEqual([
      'fx-business',
      'fx-composition',
      'fx-entry',
      'storage',
    ])
    expect((run.startup['startedRows'] as string[]).at(-1)).toBe('fx-entry')
    expect((run.startup['startedRows'] as string[]).indexOf('fx-business')).toBeGreaterThan(
      (run.startup['startedRows'] as string[]).indexOf('fx-composition'),
    )
    expect(log).toEqual([
      'start:fx-composition',
      'start:fx-business',
      'start:fx-entry',
      'stop:fx-entry',
      'stop:fx-business',
      'stop:fx-composition',
    ])
    const stops = run.of('shutdown-step').filter(r => r['action'] === 'stop-call')
    expect(stops.map(r => r['row'])).toEqual([
      'fx-entry',
      'fx-business',
      'storage',
      'fx-composition',
    ])
    expect(seq(run, 'report-fixed')[0]).toBeLessThan(seq(run, 'report-settled-call')[0]!)
    expect(storageEvents).toEqual(['start', 'close:assembly', 'report-settled'])
  })

  it('a body whose stop hangs is incomplete at D, the storage phase still runs, exit 5', async () => {
    const log: string[] = []
    const run = await serveOnce({
      distribution: tree([
        { id: 'fx-business', plugin: 'fxBusiness' },
        { id: 'storage', plugin: 'fixtureStorage' },
      ]),
      plugins: {
        stubPlugin,
        fixtureStorage: fixturePlugins.fixtureStorage,
        fxBusiness: syntheticRow({ id: 'fx-business', phase: 'business', log, hangOnStop: true }),
      },
      entryObjects: [fixtureStorageHost()],
      shutdownDeadlineMs: 200,
    })
    expect(run.result.exitCode).toBe(5)
    expect(run.of('shutdown-result')[0]).toMatchObject({
      overall: 'incomplete',
      outcomes: [
        { row: 'fx-business', result: { kind: 'incomplete' } },
        { row: 'storage', result: { kind: 'settled' } },
      ],
    })
    expect(storageEvents).toContain('close:assembly')
  })
})
