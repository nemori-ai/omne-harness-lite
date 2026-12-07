export type LineStop = Readonly<{ id: string; body: LineRegion | null }>
export type LineLink = Readonly<{ from: string; to: string; back: boolean }>
export type LineRegion = Readonly<{
  start: string
  stops: readonly LineStop[]
  links: readonly LineLink[]
}>

export type LineRow = Readonly<{
  id: string
  lane: number
  slot: number
  span: number
  body: LineLayout | null
}>
export type LineRun = Readonly<{ from: string; to: string; via: number }>
export type LineReturn = Readonly<{ to: string; from: readonly string[] }>
export type LineLayout = Readonly<{
  rows: readonly LineRow[]
  lanes: number
  runs: readonly LineRun[]
  returns: readonly LineReturn[]
  span: number
}>
export type GridPoint = readonly [lane: number, slot: number]

type Wiring = Readonly<{
  ids: readonly string[]
  forward: readonly LineLink[]
  back: readonly LineLink[]
  out: ReadonlyMap<string, readonly string[]>
  into: ReadonlyMap<string, readonly string[]>
}>

function wiringOf({ stops, links }: LineRegion): Wiring {
  const ids = [...new Set(stops.map(stop => stop.id))]
  const known = new Set(ids)
  const once = (wanted: boolean): LineLink[] =>
    links.filter(
      (link, at) =>
        link.back === wanted &&
        known.has(link.from) &&
        known.has(link.to) &&
        links.findIndex(
          other => other.back === wanted && other.from === link.from && other.to === link.to,
        ) === at,
    )
  const forward = once(false)
  const ends = (mine: keyof LineLink, theirs: 'from' | 'to'): Map<string, string[]> =>
    new Map(
      ids.map(id => [id, forward.filter(link => link[mine] === id).map(link => link[theirs])]),
    )
  return { ids, forward, back: once(true), out: ends('from', 'to'), into: ends('to', 'from') }
}

function rowOrder(start: string, { ids, out, into }: Wiring): string[] {
  const waiting = new Map(ids.map(id => [id, into.get(id)!.length]))
  const roots = ids.filter(id => waiting.get(id) === 0)
  const stack = [...roots.filter(id => id !== start).reverse(), ...roots.filter(id => id === start)]
  const rows: string[] = []
  const placed = new Set<string>()
  const drain = (): void => {
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      if (placed.has(id)) continue
      placed.add(id)
      rows.push(id)
      for (const to of [...out.get(id)!].reverse()) {
        const left = waiting.get(to)! - 1
        waiting.set(to, left)
        if (left === 0) stack.push(to)
      }
    }
  }
  drain()
  for (const id of ids) {
    if (placed.has(id)) continue
    stack.push(id)
    drain()
  }
  return rows
}

type Hold = Readonly<{ top: number; bottom: number; tag: string }>

class Lanes {
  readonly #held: Hold[][] = []

  get count(): number {
    return this.#held.length
  }

  free(lane: number, top: number, bottom: number, tag: string): boolean {
    return (this.#held[lane] ?? []).every(
      hold => hold.bottom < top || hold.top > bottom || hold.tag === tag,
    )
  }

  take(lane: number, top: number, bottom: number, tag: string): number {
    ;(this.#held[lane] ??= []).push({ top, bottom, tag })
    return lane
  }

  find(from: number, top: number, bottom: number, tag: string): number {
    let lane = from
    while (!this.free(lane, top, bottom, tag)) lane += 1
    return this.take(lane, top, bottom, tag)
  }
}

type Seating = Readonly<{ lane: ReadonlyMap<string, number>; runs: LineRun[]; lanes: Lanes }>

function ownersOf(rows: readonly string[], { out, into }: Wiring): Map<string, string> {
  const rowOf = new Map(rows.map((id, at) => [id, at]))
  const owner = new Map<string, string>()
  for (const id of rows) {
    const above = into
      .get(id)!
      .filter(from => rowOf.get(from)! < rowOf.get(id)!)
      .sort((one, other) => rowOf.get(one)! - rowOf.get(other)!)
    const chosen = above.find(from => out.get(from)![0] === id) ?? above[0]
    if (chosen !== undefined) owner.set(id, chosen)
  }
  return owner
}

function seat(
  rows: readonly string[],
  wiring: Wiring,
  owner: ReadonlyMap<string, string>,
): Seating {
  const rowOf = new Map(rows.map((id, at) => [id, at]))
  const owned = new Map(
    rows.map(id => [id, wiring.out.get(id)!.filter(to => owner.get(to) === id)]),
  )
  const lanes = new Lanes()
  const lane = new Map<string, number>()
  const rails = new Map<string, number>()
  const runs: LineRun[] = []
  for (const id of rows) {
    const at = rowOf.get(id)!
    const from = owner.get(id)
    if (from === undefined) {
      lane.set(id, lanes.find(at === 0 ? 0 : 1, at, at, `at:${id}`))
      continue
    }
    const below = rowOf.get(from)! + 0.5
    const beside = lane.get(from)!
    const [main, ...branches] = owned.get(from)!
    if (main === id) {
      const kept = lanes.free(beside, below, at, `to:${id}`)
      const via = kept
        ? lanes.take(beside, below, at, `to:${id}`)
        : lanes.find(beside + 1, below, at, `to:${id}`)
      lane.set(id, via)
      runs.push({ from, to: id, via })
    } else if (branches.length === 1) {
      const via = lanes.find(beside + 1, below, at, `to:${id}`)
      lane.set(id, via)
      runs.push({ from, to: id, via })
    } else {
      const last = Math.max(...branches.map(branch => rowOf.get(branch)!))
      const rail = rails.get(from) ?? lanes.find(beside + 1, below, last, `rail:${from}`)
      rails.set(from, rail)
      lane.set(id, lanes.find(rail + 1, at, at, `at:${id}`))
      runs.push({ from, to: id, via: rail })
    }
  }
  return { lane, runs, lanes }
}

function join(
  rows: readonly string[],
  wiring: Wiring,
  owner: ReadonlyMap<string, string>,
  seating: Seating,
): void {
  const rowOf = new Map(rows.map((id, at) => [id, at]))
  const { lane, lanes, runs } = seating
  for (const { from, to } of wiring.forward) {
    if (owner.get(to) === from) continue
    const top = rowOf.get(from)! + 0.5
    const bottom = rowOf.get(to)! - 0.5
    const target = lane.get(to)!
    const source = lane.get(from)!
    const via = lanes.free(target, top, bottom, `to:${to}`)
      ? lanes.take(target, top, bottom, `to:${to}`)
      : lanes.free(source, top, bottom, `from:${from}`)
        ? lanes.take(source, top, bottom, `from:${from}`)
        : lanes.find(Math.max(target, source) + 1, top, bottom, `to:${to}`)
    runs.push({ from, to, via })
  }
}

export function layoutLines(region: LineRegion): LineLayout {
  const wiring = wiringOf(region)
  const order = rowOrder(region.start, wiring)
  const owner = ownersOf(order, wiring)
  const seating = seat(order, wiring, owner)
  join(order, wiring, owner, seating)
  const rowOf = new Map(order.map((id, at) => [id, at]))
  const byRow = (one: string, other: string): number => rowOf.get(one)! - rowOf.get(other)!
  const bodies = new Map(region.stops.map(stop => [stop.id, stop.body]))
  let slot = 0
  const rows = order.map(id => {
    const inner = bodies.get(id) ?? null
    const body = inner === null ? null : layoutLines(inner)
    const row = { id, lane: seating.lane.get(id)!, slot, span: 1 + (body?.span ?? 0), body }
    slot += row.span
    return row
  })
  const returns = [...new Set(wiring.back.map(link => link.to))].sort(byRow).map(to => ({
    to,
    from: wiring.back
      .filter(link => link.to === to)
      .map(link => link.from)
      .sort(byRow),
  }))
  return { rows, lanes: seating.lanes.count, runs: seating.runs, returns, span: slot }
}

export function runPoints(layout: LineLayout, run: LineRun): readonly GridPoint[] {
  const from = layout.rows.find(row => row.id === run.from)
  const to = layout.rows.find(row => row.id === run.to)
  if (from === undefined || to === undefined) return []
  const points: GridPoint[] = [
    [from.lane, from.slot],
    [run.via, from.slot],
    [run.via, to.slot],
    [to.lane, to.slot],
  ]
  return points.filter((point, at) => {
    const before = points[at - 1]
    return before === undefined || before[0] !== point[0] || before[1] !== point[1]
  })
}
