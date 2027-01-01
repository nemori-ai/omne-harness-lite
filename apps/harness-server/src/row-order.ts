import type { Context } from '@deepseek-ai/cordis'
import { edgesOf, startsAfter, stopsAfter, withAsked, type RowEdges } from '@omne-harness/assembly'
import { liveEdges, rowOwner, type StartOrder } from '@omne-harness/assembly-cordis/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import type { LoadedRow } from './readiness.ts'
import type { RowId, RowManifest } from './types.ts'

type Declared = Readonly<{ row: Readonly<{ id: RowId }>; manifest: RowManifest }>

const declaredEdges = (rows: readonly Declared[]): RowEdges =>
  edgesOf(
    rows.map(({ row, manifest }) => ({
      name: row.id,
      provides: manifest.provides,
      injects: manifest.injects,
    })),
  )

type Live = Readonly<{ root: Context; loaded: readonly LoadedRow[] }>

export type RowOrder = Readonly<{
  edges: RowEdges
  /** `consumer>provider` for every edge the live tree has and no manifest declares. */
  undeclared: readonly string[]
}>

/** What the rows declare, joined with what the live tree has: a manifest does not list what a child fiber injects. */
export function rowOrder(rows: readonly Declared[], live?: Live): RowOrder {
  const declared = declaredEdges(rows)
  if (live === undefined) return { edges: declared, undeclared: [] }
  const seen = liveEdges(live.root, live.loaded)
  const undeclared: string[] = []
  const edges = new Map(
    [...declared].map(([row, needed]) => {
      const extra = (seen.get(row) ?? []).filter(other => !needed.includes(other))
      undeclared.push(...extra.map(other => `${row}>${other}`))
      return [row, [...needed, ...extra]]
    }),
  )
  return { edges, undeclared }
}

/** A row starts after the rows it needs; the rows that open admission start once every other has. */
export function startOrderOf(order: RowOrder, rows: readonly Declared[]): StartOrder {
  const admission = rows.filter(({ manifest }) => manifest.phase === 'entry')
  return { after: startsAfter(order.edges), last: new Set(admission.map(({ row }) => row.id)) }
}

/** For each row that asks for something until it has stopped, the rows that give it now. */
export function givenTo(rows: readonly Declared[], { root, loaded }: Live): RowEdges {
  const ownerOf = rowOwner(loaded)
  const dynamis = root.get(dynamisKey)
  return new Map(
    rows.flatMap(({ row, manifest: { asks } }) => {
      if (asks === undefined) return []
      const services = rows.filter(({ manifest }) =>
        manifest.provides.some(name => asks.services.includes(name)),
      )
      const fibers = asks.points.flatMap(point => dynamis?.contributors(point) ?? [])
      const givers = [
        ...services.map(each => each.row.id as string),
        ...fibers.flatMap(fiber => ownerOf(fiber) ?? []),
      ]
      return [[row.id, [...new Set(givers)]] as const]
    }),
  )
}

/** A row stops after the rows that need it, and after those that still ask it for something while they stop. */
export function stopOrderOf(
  order: RowOrder,
  given: RowEdges = new Map(),
  warn: (line: string) => void = () => {},
): ReadonlyMap<RowId, readonly RowId[]> {
  const { edges, leftOut } = withAsked(order.edges, given)
  for (const [row, giver] of leftOut)
    warn(
      `${row} still asks ${giver} for something while it stops, but ${giver} needs ${row} and stops before it`,
    )
  return stopsAfter(edges) as ReadonlyMap<RowId, readonly RowId[]>
}
