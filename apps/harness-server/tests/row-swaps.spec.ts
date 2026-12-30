import { readFileSync } from 'node:fs'
import { declareRow, planChange, wayOf, type Swap } from '@omne-harness/assembly'
import { describe, expect, it } from 'vitest'
import { releasePlugins } from './support/release-plugins.ts'
import { createHostFilesRuntime } from '../src/host-files.ts'
import { PLACEHOLDER_SWAP, STUB_EXPORT, serveProfile } from '../src/profile.ts'
import { createExecutionHostBinding, systemSources } from '../src/rows/execution-host/index.ts'
import { createTelemetryBinding } from '../src/rows/telemetry/index.ts'
import type { RowDeclaration } from '../src/row.ts'
import type { RowId } from '../src/types.ts'

type Released = Readonly<{
  id: string
  swap: Swap | undefined
  provides: readonly string[]
  injects: readonly string[]
  declaration?: RowDeclaration
}>

/** Every row of the release as `serve` builds it: the factory rows bound, the placeholders as the run gives them. */
function releaseRows(): Released[] {
  const distribution = JSON.parse(
    readFileSync(new URL('../config/serve.distribution.json', import.meta.url), 'utf8'),
  ) as { rows: { id: string; plugin: string }[] }
  const runtime = createHostFilesRuntime({ diagnose: () => undefined })
  const profile = serveProfile({
    ...releasePlugins,
    executionHost: createExecutionHostBinding(runtime, systemSources(process.pid)).plugin,
    telemetry: createTelemetryBinding({ write: () => undefined, stderr: () => undefined }).plugin,
  })
  return distribution.rows.map(row => {
    if (row.plugin === STUB_EXPORT) {
      const manifest = profile.stubManifests.get(row.id as RowId)
      return {
        id: row.id,
        swap: PLACEHOLDER_SWAP,
        provides: manifest?.provides ?? [],
        injects: manifest?.injects ?? [],
      }
    }
    const declared = profile.declarations.get(row.plugin)
    if (declared === undefined) throw new Error(`row ${row.id} carries no declaration`)
    const { declaration } = declared
    return { id: row.id, swap: declaration.swap, ...declaration.manifest, declaration }
  })
}

describe('every row of the release says how it is swapped (HS-62)', () => {
  const rows = releaseRows()

  it('each one declares one of the three ways, and a restart says why', () => {
    const undeclared = rows.filter(row => row.swap === undefined).map(row => row.id)
    expect(undeclared).toEqual([])
    const whyless = rows.filter(
      row => typeof row.swap === 'object' && row.swap.why.trim().length === 0,
    )
    expect(whyless).toEqual([])
    const ways = Object.groupBy(rows, row => wayOf(row.swap as Swap))
    console.log(
      `${String(rows.length)} rows: ${Object.entries(ways)
        .map(([way, each]) => `${way} ${String(each?.length ?? 0)}`)
        .join(', ')}`,
    )
  })

  it('a row that swaps its implementation with keys to provide has a contract for each, and an entry or a part no generation changes', () => {
    const short = rows.flatMap(row => {
      const declaration = row.declaration
      if (declaration === undefined || row.swap !== 'implementation') return []
      const entered = new Set([
        ...(declaration.entries ?? []).map(entry => String(entry.key)),
        ...(declaration.fixed ?? []).flatMap(plugin => plugin.provide ?? []),
      ])
      return declaration.manifest.provides
        .filter(key => !entered.has(key) || declaration.contracts?.[key] === undefined)
        .map(key => `${row.id}:${key}`)
    })
    expect(short).toEqual([])
  })

  it('the impact of swapping any row for itself is decided, and a restart names the row and its reason', () => {
    const graph = rows.map(row =>
      declareRow({
        name: row.id,
        provides: row.provides,
        injects: row.injects,
        swap: row.swap as Swap,
        contracts: row.declaration?.contracts ?? {},
      }),
    )
    const outcomes: Record<string, number> = {}
    for (const each of graph) {
      const impact = planChange(graph, { kind: 'replace', row: each.name, next: each })
      expect(impact.kind, each.name).toBe('impact')
      if (impact.kind !== 'impact') continue
      if (wayOf(each.swap) === 'implementation')
        expect(impact.way, each.name).toBe('implementation')
      const named = impact.reasons.filter(reason => reason.startsWith('restart-only:'))
      expect(named.length > 0, each.name).toBe(impact.way === 'restart')
      outcomes[impact.way] = (outcomes[impact.way] ?? 0) + 1
    }
    console.log(`swapping each row for itself: ${JSON.stringify(outcomes)}`)
  })
})
