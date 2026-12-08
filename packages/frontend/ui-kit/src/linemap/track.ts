import { brush, dot, type Point, type Stroke } from '../icons/brush.ts'
import { runPoints, type LineLayout, type LineReturn, type LineRun } from './layout.ts'

export const ROW = 32
export const LINE = 0.6
const LANE = 18
const RETURN = 11
const EDGE = 8
const SEAT = 10
const BEND = 8
const STEP = 14
const HEAD = 5
const NEST = 8
const BEAD = 1.5

export type Rail = Readonly<{
  width: number
  height: number
  lane(lane: number): number
  back(index: number): number
  row(slot: number): number
}>

export function railOf(layout: LineLayout, nested: boolean): Rail {
  const inset = nested ? NEST : 0
  const backs = layout.returns.length
  const first = inset + (backs === 0 ? SEAT + 2 : EDGE + (backs - 1) * RETURN + SEAT + 8)
  return {
    width: first + Math.max(layout.lanes - 1, 0) * LANE + SEAT + 6,
    height: layout.span * ROW,
    lane: lane => first + lane * LANE,
    back: index => inset + EDGE + index * RETURN,
    row: slot => slot * ROW + ROW / 2,
  }
}

const toward = (from: Point, to: Point, by: number): Point => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1
  const reach = Math.min(by, length / 2)
  return [
    from[0] + ((to[0] - from[0]) / length) * reach,
    from[1] + ((to[1] - from[1]) / length) * reach,
  ]
}

function eased(corners: readonly Point[]): Point[] {
  const turned = corners.flatMap((corner, at): Point[] => {
    const before = corners[at - 1]
    const after = corners[at + 1]
    if (before === undefined || after === undefined) return [corner]
    const into = toward(corner, before, BEND)
    const out = toward(corner, after, BEND)
    return [
      into,
      [(into[0] + 2 * corner[0] + out[0]) / 4, (into[1] + 2 * corner[1] + out[1]) / 4],
      out,
    ]
  })
  return turned.flatMap((point, at): Point[] => {
    const next = turned[at + 1]
    if (next === undefined) return [point]
    const steps = Math.max(1, Math.round(Math.hypot(next[0] - point[0], next[1] - point[1]) / STEP))
    return Array.from({ length: steps }, (_, step) => [
      point[0] + ((next[0] - point[0]) * step) / steps,
      point[1] + ((next[1] - point[1]) * step) / steps,
    ])
  })
}

const line = (corners: readonly Point[]): Stroke => brush(eased(corners), LINE)

function head(tip: Point, from: Point): Stroke[] {
  const [x, y] = toward(tip, from, HEAD)
  const [dx, dy] = [(tip[1] - y) * 0.7, (x - tip[0]) * 0.7]
  return [brush([[x + dx, y + dy], tip], LINE), brush([[x - dx, y - dy], tip], LINE)]
}

function along(from: Point, to: Point, count: number): Point[] {
  return Array.from({ length: count }, (_, at) => {
    const share = (at + 1) / (count + 1)
    return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share]
  })
}

export type Drawn = Readonly<{ stroke: Stroke; beads(count: number): Point[] }>

const drawn = (corners: readonly Point[], stretch: number): Drawn => ({
  stroke: line(corners),
  beads: count => along(corners.at(stretch)!, corners.at(stretch + 1)!, count),
})

export function runTrack(layout: LineLayout, rail: Rail, run: LineRun): Drawn {
  const corners = runPoints(layout, run).map(([lane, slot]): Point => [
    rail.lane(lane),
    rail.row(slot),
  ])
  const last = corners.length - 1
  return drawn(
    corners.map((corner, at) =>
      at === 0
        ? toward(corner, corners[1]!, SEAT)
        : at === last
          ? toward(corner, corners[last - 1]!, SEAT)
          : corner,
    ),
    -2,
  )
}

export type ReturnTrack = Readonly<{
  trunks: readonly Stroke[]
  heads: readonly Stroke[]
  turn: Drawn | null
  branches: readonly Readonly<{ from: string; drawn: Drawn }>[]
}>

export function returnTrack(
  layout: LineLayout,
  rail: Rail,
  index: number,
  back: LineReturn,
): ReturnTrack {
  const seat = (id: string): Point => {
    const row = layout.rows.find(candidate => candidate.id === id)!
    return [rail.lane(row.lane), rail.row(row.slot)]
  }
  const x = rail.back(index)
  const [tx, ty] = seat(back.to)
  const tip: Point = [tx - SEAT - 2, ty]
  const others = back.from.filter(from => from !== back.to).map(from => ({ from, at: seat(from) }))
  if (others.length === 0) {
    const turn: Point[] = [
      [tx - SEAT, ty + 5],
      [tx - SEAT - 9, ty + 8],
      [tx - SEAT - 12, ty],
      [tx - SEAT - 9, ty - 8],
      [tx - SEAT - 1, ty - 5],
    ]
    return {
      trunks: [],
      heads: head(turn.at(-1)!, turn.at(-2)!),
      turn: { stroke: brush(turn, LINE), beads: count => along(turn[1]!, turn[3]!, count) },
      branches: [],
    }
  }
  const lowest = Math.max(...others.map(({ at }) => at[1]))
  const highest = Math.min(...others.map(({ at }) => at[1]))
  const ends = [...(lowest > ty ? [lowest] : []), ...(highest < ty ? [highest] : [])]
  return {
    trunks: ends.map(y => line([[x, y - Math.sign(y - ty) * BEND], [x, ty], tip])),
    heads: head(tip, [x, ty]),
    turn: null,
    branches: others.map(({ from, at: [sx, sy] }) => ({
      from,
      drawn: drawn(
        [
          [sx - SEAT, sy],
          [x, sy],
          [x, sy + Math.sign(ty - sy) * BEND * 1.5],
        ],
        0,
      ),
    })),
  }
}

export function bracket(rail: Rail): Stroke {
  return brush(
    eased([
      [NEST - 1, 4],
      [3, 8],
      [3, rail.height - 8],
      [NEST - 1, rail.height - 4],
    ]),
    0.5,
  )
}

export const bead = (at: Point): Stroke => dot(at, BEAD)

export const WASH = brush(
  [
    [6, 16.5],
    [100, 15.3],
    [220, 16.6],
    [314, 15.5],
  ],
  11,
)
