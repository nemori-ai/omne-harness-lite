import { Context, type Plugin } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import {
  describeDiagnostic,
  disposeTree,
  startTree,
  type ExternalRowSpec,
  type StartResult,
} from '../src/loader.ts'
import { describeRow } from '../src/readiness.ts'
import { createStubPlugin } from '../src/s0/stub-plugin.ts'
import { createTrust } from '../src/trust.ts'
import type { PluginRow, RowId, RowManifest } from '../src/types.ts'

const live: Array<{ root: Context; result: StartResult }> = []
afterEach(async () => {
  while (live.length > 0) {
    const { root, result } = live.pop()!
    if (result.kind === 'started') await disposeTree(root, [...result.rows, ...result.external])
  }
})

const manifestOf = (over: Partial<RowManifest> = {}): RowManifest => ({
  provides: [],
  injects: [],
  phase: null,
  sameProviderGroup: null,
  ...over,
})

function official(id: string, provides: readonly string[] = []) {
  const manifest = manifestOf({ provides })
  const row: PluginRow = { id: id as RowId, plugin: 'stub', config: {}, source: 'distribution' }
  return {
    row,
    manifest,
    plugin: createStubPlugin({ id: row.id, manifest, hooks: { observe: () => undefined } }),
  }
}

const external = (id: string, plugin: Plugin.Object, injects: readonly string[] = []) =>
  ({ id: id as RowId, config: {}, manifest: manifestOf({ injects }), plugin }) as ExternalRowSpec

async function start(external: readonly ExternalRowSpec[]) {
  const root = new Context()
  const result = await startTree({
    root,
    trust: createTrust([], new Map()),
    rows: [official('a', ['a.service'])],
    external,
    entryObjects: [],
    readinessTimeoutMs: 500,
    barrier: () => undefined,
  })
  live.push({ root, result })
  if (result.kind !== 'started') throw new Error(result.kind)
  return { root, result }
}

describe('external rows in a start', () => {
  it('an external row that throws on apply fails alone: the start is ready and exits 0', async () => {
    const { result } = await start([
      external('ext', {
        name: 'ext',
        apply() {
          throw new Error('the external row broke')
        },
      }),
    ])
    expect(result.report).toMatchObject({ outcome: 'ready', exitCode: 0 })
    expect(result.report.rows.map(row => row.id)).toEqual(['a'])
    const [ext] = result.external
    await ext!.fiber.await().catch(() => undefined)
    expect(describeRow(ext!, [...result.rows, ...result.external])).toMatchObject({
      id: 'ext',
      state: 'FAILED',
      error: { message: 'the external row broke' },
    })
  })

  it('an external row waiting on a service no row gives stays pending without holding the start', async () => {
    const { result } = await start([
      external('ext', { name: 'ext', inject: ['nobody.gives'], apply() {} }, ['nobody.gives']),
    ])
    expect(result.report).toMatchObject({ outcome: 'ready', exitCode: 0 })
    expect(describeRow(result.external[0]!, [...result.rows, ...result.external])).toMatchObject({
      state: 'PENDING',
      missing: ['nobody.gives'],
    })
  })

  it('an external row is mounted at the root, after the rows of the release, and gets what they provide', async () => {
    const seen: unknown[] = []
    const { root, result } = await start([
      external(
        'ext',
        { name: 'ext', inject: ['a.service'], apply: ctx => void seen.push(ctx.get('a.service')) },
        ['a.service'],
      ),
    ])
    expect(result.external[0]?.ctx).toBe(root)
    expect(describeRow(result.external[0]!, result.external)).toMatchObject({ state: 'ACTIVE' })
    expect(seen).toHaveLength(1)
  })
})

describe('the preflight of the services offered to external rows', () => {
  async function preflightOf(
    offer: Readonly<{ provides: string[]; contracts: Record<string, string> }>,
  ) {
    const root = new Context()
    const spec = {
      ...official('entry', offer.provides),
      contracts: offer.contracts,
      forExternalRows: ['calls'],
    }
    const result = await startTree({
      root,
      trust: createTrust([], new Map()),
      rows: [spec],
      entryObjects: [],
      readinessTimeoutMs: 500,
      barrier: () => undefined,
    })
    live.push({ root, result })
    return result
  }

  it('a row offers only what it provides, under a contract name; anything else is refused before loading', async () => {
    expect(
      await preflightOf({ provides: ['calls'], contracts: { calls: 'calls/1' } }),
    ).toMatchObject({
      kind: 'started',
    })
    for (const offer of [
      { provides: [], contracts: { calls: 'calls/1' } },
      { provides: ['calls'], contracts: {} },
    ])
      expect(await preflightOf(offer)).toEqual({
        kind: 'rejected',
        exitCode: 2,
        diagnostics: [{ kind: 'external-offer', row: 'entry', name: 'calls' }],
      })
    expect(
      describeDiagnostic({ kind: 'external-offer', row: 'entry' as RowId, name: 'calls' }),
    ).toBe(
      'row "entry" offers "calls" to external rows, which it does not provide under a contract name',
    )
  })
})
