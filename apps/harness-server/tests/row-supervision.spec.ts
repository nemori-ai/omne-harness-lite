import type { Context, Plugin } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { stubPlugin } from '../src/cordis.ts'
import { defineRow } from '../src/row.ts'
import { serveOnce } from './fixtures/serve/harness.ts'
import { fixturePlugins, fixtureStorageHost, syntheticRow } from './fixtures/serve/index.ts'

const tree = (rows: readonly (readonly [id: string, plugin: string])[]) => ({
  rows: rows.map(([id, plugin]) => ({ id, plugin, config: {} })),
})

/** Says when the process serves: a row of these tests acts on itself after that, not after a guessed delay. */
function startup() {
  const served = Promise.withResolvers<void>()
  const seen = (record: Readonly<{ kind?: unknown }>): void => {
    if (record.kind === 'startup-result') setTimeout(served.resolve, 50)
  }
  return { served: served.promise, seen }
}

/** A row with no lifecycle handle whose plugin does `then` once the process serves. */
function quietRow(
  id: string,
  manifest: { provides: string[]; injects: string[] },
  served: Promise<void>,
  then: (ctx: Context) => void,
): Plugin.Object {
  return defineRow({
    row: id,
    implementation: 'real',
    manifest: { ...manifest, sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      name: id,
      inject: manifest.injects,
      apply(ctx: Context) {
        for (const name of manifest.provides) ctx.provide(name, { from: id })
        void served.then(() => then(ctx))
      },
    },
  })
}

describe('运行中一行没了（C21、HS-55）', () => {
  it('没有关闭阶段的行被撤下不回来：进入等依赖，期限到了以 4 退出，记录点名这一行', async () => {
    const { served, seen } = startup()
    const run = await serveOnce({
      seen,
      distribution: tree([
        ['storage', 'fixtureStorage'],
        ['fx-quiet', 'fxQuiet'],
        ['fx-entry', 'fxEntry'],
      ]),
      plugins: {
        stubPlugin,
        fixtureStorage: fixturePlugins.fixtureStorage,
        fxQuiet: quietRow('fx-quiet', { provides: [], injects: [] }, served, ctx => {
          void ctx.fiber.dispose()
        }),
        fxEntry: syntheticRow({ id: 'fx-entry', phase: 'entry' }),
      },
      entryObjects: [fixtureStorageHost()],
      stopAfterStartup: false,
      dependencyDeadlineMs: 200,
    })
    expect(run.startup).toMatchObject({ accepting: true })
    expect(run.of('row-supervision')).toEqual([
      { kind: 'row-supervision', row: 'fx-quiet', standing: 'waiting' },
    ])
    expect(run.of('supervision-exit')).toEqual([
      { kind: 'supervision-exit', row: 'fx-quiet', reason: 'dependency-deadline', code: 4 },
    ])
    expect(run.stderr).toContain('serve: row fx-quiet: dependency-deadline; the process leaves')
    expect(run.result.exitCode).toBe(4)
    // The process still closes in order: the rows that are left are stopped and the report is written.
    expect(run.of('shutdown-result')[0]).toMatchObject({ overall: 'settled' })
  })

  it('一行在运行中重跑：没有声明换法的行是换进程，进程有计划地以 0 退出', async () => {
    let runs = 0
    const { served, seen } = startup()
    const run = await serveOnce({
      seen,
      distribution: tree([
        ['storage', 'fixtureStorage'],
        ['fx-user', 'fxUser'],
        ['fx-entry', 'fxEntry'],
      ]),
      plugins: {
        stubPlugin,
        fixtureStorage: fixturePlugins.fixtureStorage,
        fxUser: quietRow('fx-user', { provides: [], injects: [] }, served, ctx => {
          runs += 1
          if (runs === 1) void ctx.fiber.restart()
        }),
        fxEntry: syntheticRow({ id: 'fx-entry', phase: 'entry' }),
      },
      entryObjects: [fixtureStorageHost()],
      stopAfterStartup: false,
      dependencyDeadlineMs: 60_000,
    })
    expect(run.of('supervision-exit')).toEqual([
      { kind: 'supervision-exit', row: 'fx-user', reason: 'row-returned', code: 0 },
    ])
    expect(run.result.exitCode).toBe(0)
  })

  it.each(['rerun', 'implementation'] as const)(
    '声明 %s 的行在运行中重跑：不退出，回到在服务；它的 start 又调了一次',
    async swap => {
      const starts: number[] = []
      const stop = new AbortController()
      let runs = 0
      const { served, seen } = startup()
      const run = await serveOnce({
        seen: record => {
          seen(record)
          const serving = record.kind === 'row-supervision' && record['standing'] === 'serving'
          if (serving) stop.abort('test: the row ran again')
        },
        distribution: tree([
          ['storage', 'fixtureStorage'],
          ['fx-body', 'fxBody'],
          ['fx-entry', 'fxEntry'],
        ]),
        plugins: {
          stubPlugin,
          fixtureStorage: fixturePlugins.fixtureStorage,
          fxBody: defineRow({
            row: 'fx-body',
            implementation: 'real',
            manifest: { provides: [], injects: [], sameProviderGroup: null },
            lifecycle: { kind: 'body', phase: 'business' },
            swap,
            body: async ctx => {
              runs += 1
              const run = runs
              if (run === 1) void served.then(() => ctx.fiber.restart())
              return {
                start: async () => void starts.push(run),
                stop: async () => ({ kind: 'settled' }),
              }
            },
          }),
          fxEntry: syntheticRow({ id: 'fx-entry', phase: 'entry' }),
        },
        entryObjects: [fixtureStorageHost()],
        stopAfterStartup: false,
        stop: stop.signal,
        dependencyDeadlineMs: 60_000,
      })
      expect(run.of('row-supervision')).toEqual([
        { kind: 'row-supervision', row: 'fx-body', standing: 'waiting' },
        { kind: 'row-supervision', row: 'fx-body', standing: 'starting' },
        { kind: 'row-supervision', row: 'fx-body', standing: 'serving' },
      ])
      expect(run.of('supervision-exit')).toEqual([])
      expect(starts).toEqual([1, 2])
      expect(run.result.exitCode).toBe(0)
    },
  )

  it('没有一行来去：进程照常服务到被要求停止，没有监督的记录', async () => {
    const run = await serveOnce({
      distribution: tree([
        ['storage', 'fixtureStorage'],
        ['fx-entry', 'fxEntry'],
      ]),
      plugins: {
        stubPlugin,
        fixtureStorage: fixturePlugins.fixtureStorage,
        fxEntry: syntheticRow({ id: 'fx-entry', phase: 'entry' }),
      },
      entryObjects: [fixtureStorageHost()],
    })
    expect([run.of('row-supervision'), run.of('supervision-exit')]).toEqual([[], []])
    expect(run.result.exitCode).toBe(0)
  })
})
