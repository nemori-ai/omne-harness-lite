import { describe, expect, it } from 'vitest'

import {
  layoutLines,
  runPoints,
  type LineLayout,
  type LineLink,
  type LineRegion,
} from '../src/linemap/layout.ts'

type Check = (region: LineRegion, layout: LineLayout) => string[]

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled<T>(items: readonly T[], next: () => number): T[] {
  const out = [...items]
  for (let at = out.length - 1; at > 0; at--) {
    const other = Math.floor(next() * (at + 1))
    ;[out[at], out[other]] = [out[other]!, out[at]!]
  }
  return out
}

/** A region that keeps the contract: forward links only run along `order`, so they close no cycle. */
function regionOf(next: () => number, depth = 0, prefix = 's'): LineRegion {
  const order = Array.from({ length: 1 + Math.floor(next() * 9) }, (_, at) => `${prefix}${at}`)
  const pick = (): string => order[Math.floor(next() * order.length)]!
  const forward = order.flatMap((from, at) =>
    order.slice(at + 1).flatMap(to => (next() < 0.32 ? [{ from, to, back: false }] : [])),
  )
  const back = Array.from({ length: Math.floor(next() * 4) }, () => ({
    from: pick(),
    to: pick(),
    back: true,
  }))
  return {
    start: order[0]!,
    stops: shuffled(order, next).map(id => ({
      id,
      body: depth < 2 && next() < 0.18 ? regionOf(next, depth + 1, `${id}.`) : null,
    })),
    links: shuffled([...forward, ...back], next),
  }
}

const name = (link: Pick<LineLink, 'from' | 'to'>): string => `${link.from}>${link.to}`
const unique = (names: readonly string[]): string[] => [...new Set(names)].sort()

const oneRowEach: Check = (region, layout) => {
  const rows = layout.rows.map(row => row.id).sort()
  const stops = region.stops.map(stop => stop.id).sort()
  const off = layout.rows.filter(row => row.lane < 0 || row.lane >= layout.lanes)
  return [
    ...(rows.join() === stops.join() ? [] : [`rows ${rows.join()} for stops ${stops.join()}`]),
    ...off.map(row => `${row.id} sits in lane ${row.lane} of ${layout.lanes}`),
  ]
}

const runsGoDown: Check = (_region, layout) =>
  layout.runs.flatMap(run => {
    const slots = runPoints(layout, run).map(([, slot]) => slot)
    const sinks = slots.some((slot, at) => at > 0 && slot < slots[at - 1]!)
    return sinks || slots.at(-1)! <= slots[0]! ? [`${name(run)} does not go down: ${slots}`] : []
  })

function verticals(layout: LineLayout) {
  return layout.runs.flatMap(run => {
    const points = runPoints(layout, run)
    return points.flatMap(([lane, slot], at) => {
      const next = points[at + 1]
      return next !== undefined && next[0] === lane && next[1] !== slot
        ? [{ run, lane, top: Math.min(slot, next[1]), bottom: Math.max(slot, next[1]) }]
        : []
    })
  })
}

const lanesShareOneEnd: Check = (_region, layout) => {
  const all = verticals(layout)
  return all.flatMap((one, at) =>
    all.slice(at + 1).flatMap(other => {
      const apart = one.lane !== other.lane || one.bottom <= other.top || other.bottom <= one.top
      const kin = one.run.from === other.run.from || one.run.to === other.run.to
      return apart || kin ? [] : [`${name(one.run)} and ${name(other.run)} share lane ${one.lane}`]
    }),
  )
}

const runsPassNoStop: Check = (_region, layout) =>
  verticals(layout).flatMap(({ run, lane, top, bottom }) =>
    layout.rows
      .filter(row => row.lane === lane && row.slot > top && row.slot < bottom)
      .map(row => `${name(run)} passes through ${row.id}`),
  )

const backOnlyInReturns: Check = (region, layout) => {
  const known = new Set(region.stops.map(stop => stop.id))
  const live = region.links.filter(link => known.has(link.from) && known.has(link.to))
  const runs = layout.runs.map(name)
  const returned = layout.returns.flatMap(({ to, from }) =>
    from.map(source => name({ from: source, to })),
  )
  const targets = layout.returns.map(({ to }) => to)
  return [
    ...(runs.slice().sort().join() === unique(live.filter(link => !link.back).map(name)).join()
      ? []
      : [`runs are ${runs.join()}`]),
    ...(returned.slice().sort().join() === unique(live.filter(link => link.back).map(name)).join()
      ? []
      : [`returns are ${returned.join()}`]),
    ...(unique(targets).length === targets.length ? [] : [`two return lanes reach one stop`]),
  ]
}

const bodiesWrapTheirRows: Check = (region, layout) => {
  const bodies = new Map(region.stops.map(stop => [stop.id, stop.body]))
  let slot = 0
  const off = layout.rows.flatMap(row => {
    const wrong =
      row.slot !== slot ||
      row.span !== 1 + (row.body?.span ?? 0) ||
      (row.body === null) !== (bodies.get(row.id) === null)
    slot += row.span
    return wrong ? [`${row.id} takes slot ${row.slot} for ${row.span}`] : []
  })
  return layout.span === slot ? off : [...off, `the region spans ${layout.span}, its rows ${slot}`]
}

/** The chain of first forward links from the start, while each stop on it has no other upstream. */
const mainLineKeepsLaneZero: Check = (region, layout) => {
  const forward = region.links.filter(link => !link.back)
  const lane = new Map(layout.rows.map(row => [row.id, row.lane]))
  const off: string[] = []
  for (let at: string | undefined = region.start, seen = new Set<string>(); at !== undefined;) {
    if (lane.get(at) !== 0) off.push(`${at} of the main line sits in lane ${lane.get(at)}`)
    seen.add(at)
    const head: string | undefined = forward.find(link => link.from === at)?.to
    const alone = unique(forward.filter(link => link.to === head).map(name)).length === 1
    at = head !== undefined && alone && !seen.has(head) ? head : undefined
  }
  return off
}

const same = (one: LineLayout, other: LineLayout): string[] =>
  JSON.stringify(one) === JSON.stringify(other) ? [] : ['two layouts differ']

/** Applies a check to a region and to every body inside it. */
function throughout(check: Check): Check {
  const walk: Check = (region, layout) => [
    ...check(region, layout),
    ...region.stops.flatMap(stop => {
      const body = layout.rows.find(row => row.id === stop.id)?.body
      return stop.body === null || body == null ? [] : walk(stop.body, body)
    }),
  ]
  return walk
}

const KEPT: readonly (readonly [string, Check])[] = [
  ['every stop takes exactly one row', oneRowEach],
  ['a forward line only goes down', runsGoDown],
  ['lines that share a stretch of a lane leave one stop or reach one stop', lanesShareOneEnd],
  ['a line passes through no other stop', runsPassNoStop],
  ['a way back is only in a return lane, a forward line only among the runs', backOnlyInReturns],
  ['a body wraps its rows', bodiesWrapTheirRows],
  ['the main line keeps the leftmost lane', mainLineKeepsLaneZero],
]

const SEEDS = Array.from({ length: 400 }, (_, at) => at + 1)

describe('the layout of random regions that keep the contract', () => {
  it.each(KEPT)('%s', (_title, check) => {
    for (const seed of SEEDS) {
      const region = regionOf(random(seed))
      expect({ seed, off: throughout(check)(region, layoutLines(region)) }).toEqual({
        seed,
        off: [],
      })
    }
  })

  it('is the same for the same region, however often it is asked', () => {
    for (const seed of SEEDS) {
      const region = regionOf(random(seed))
      expect(same(layoutLines(region), layoutLines(structuredClone(region)))).toEqual([])
    }
  })

  it('draws regions that differ: the generator does not hand out one shape', () => {
    const shapes = new Set(SEEDS.map(seed => JSON.stringify(layoutLines(regionOf(random(seed))))))
    const bodies = SEEDS.filter(seed =>
      regionOf(random(seed)).stops.some(stop => stop.body !== null),
    )
    expect(shapes.size).toBeGreaterThan(200)
    expect(bodies.length).toBeGreaterThan(100)
  })
})

function region(start: string, stops: string, links: string): LineRegion {
  return {
    start,
    stops: stops.split(' ').map(id => ({ id, body: null })),
    links: links.split(' ').map(link => {
      const [from, to] = link.split(/[>~]/) as [string, string]
      return { from, to, back: link.includes('~') }
    }),
  }
}

const seats = (layout: LineLayout): string[] => layout.rows.map(row => `${row.id}@${row.lane}`)
const ways = (layout: LineLayout): string[] => layout.runs.map(run => `${name(run)}|${run.via}`)

const FORK = region('A', 'A B C X Y', 'A>B A>X B>C X>Y')

describe('the checks tell a broken layout from a kept one', () => {
  const kept = layoutLines(FORK)
  const row = (id: string) => kept.rows.find(candidate => candidate.id === id)!

  it('keeps every check on the region the broken layouts start from', () => {
    for (const [, check] of KEPT) expect(check(FORK, kept)).toEqual([])
    expect(seats(kept)).toEqual(['A@0', 'B@0', 'C@0', 'X@1', 'Y@1'])
  })

  it.each<readonly [string, Check, LineRegion, LineLayout]>([
    ['a missing row', oneRowEach, FORK, { ...kept, rows: kept.rows.slice(1) }],
    [
      'a lane two unrelated lines share',
      lanesShareOneEnd,
      FORK,
      { ...kept, runs: kept.runs.map(run => (name(run) === 'B>C' ? { ...run, via: 1 } : run)) },
    ],
    [
      'a stop set on a passing line',
      runsPassNoStop,
      FORK,
      { ...kept, rows: kept.rows.map(seat => (seat.id === 'C' ? { ...seat, lane: 1 } : seat)) },
    ],
    [
      'a forward line dropped from the runs',
      backOnlyInReturns,
      FORK,
      { ...kept, runs: kept.runs.slice(1) },
    ],
    [
      'a span one short',
      bodiesWrapTheirRows,
      FORK,
      { ...kept, rows: kept.rows.map(seat => (seat.id === 'B' ? { ...seat, span: 0 } : seat)) },
    ],
    [
      'a start off the leftmost lane',
      mainLineKeepsLaneZero,
      FORK,
      { ...kept, rows: kept.rows.map(seat => (seat.id === 'A' ? { ...seat, lane: 1 } : seat)) },
    ],
  ])('%s is told', (_title, check, checked, broken) => {
    expect(check(checked, broken)).not.toEqual([])
  })

  it('tells a way back handed over as a forward line: some line then goes up', () => {
    const cycle = region('A', 'A B C', 'A>B B>C C>A')
    const drawn = layoutLines(cycle)
    expect(oneRowEach(cycle, drawn)).toEqual([])
    expect(runsGoDown(cycle, drawn)).not.toEqual([])
    expect(seats(drawn)).toEqual(['A@0', 'B@0', 'C@0'])
    expect(ways(drawn)).toEqual(['A>B|0', 'B>C|0', 'C>A|0'])
    const apart = region('A', 'A X Y', 'X>Y Y>X')
    expect(oneRowEach(apart, layoutLines(apart))).toEqual([])
  })

  it('tells a way back moved among the runs', () => {
    const turning = region('A', 'A B', 'A>B B~A')
    const drawn = layoutLines(turning)
    const moved = { ...drawn, returns: [], runs: [...drawn.runs, { from: 'B', to: 'A', via: 0 }] }
    expect(backOnlyInReturns(turning, drawn)).toEqual([])
    expect(backOnlyInReturns(turning, moved)).not.toEqual([])
  })

  it('tells two layouts apart', () => {
    expect(same(kept, { ...kept, lanes: kept.lanes + 1 })).not.toEqual([])
    expect(row('X').slot).toBe(3)
  })
})

describe('the regions whose drawing was looked at', () => {
  it('lays the official loop out as a main line, a rail of three and two return lanes', () => {
    const official = layoutLines(
      region(
        'take',
        'take model wait_person compact act finish',
        'take>model model>act model~take model>finish model>compact model>wait_person wait_person~model compact~model act~take finish~take',
      ),
    )
    expect(seats(official)).toEqual([
      'take@0',
      'model@0',
      'act@0',
      'finish@2',
      'compact@2',
      'wait_person@2',
    ])
    expect(ways(official)).toEqual([
      'take>model|0',
      'model>act|0',
      'model>finish|1',
      'model>compact|1',
      'model>wait_person|1',
    ])
    expect(official.lanes).toBe(3)
    expect(official.returns).toEqual([
      { to: 'take', from: ['model', 'act', 'finish'] },
      { to: 'model', from: ['compact', 'wait_person'] },
    ])
  })

  it('lets a side stop join the main line again along the lane of where it goes', () => {
    const reflexion = layoutLines(
      region(
        'take',
        'take attempt judge reflect finish',
        'take>attempt attempt>judge attempt>reflect judge>finish judge>reflect reflect~attempt reflect>finish',
      ),
    )
    expect(seats(reflexion)).toEqual(['take@0', 'attempt@0', 'judge@0', 'reflect@1', 'finish@0'])
    expect(ways(reflexion).sort()).toEqual(
      [
        'take>attempt|0',
        'attempt>judge|0',
        'attempt>reflect|1',
        'judge>finish|0',
        'judge>reflect|1',
        'reflect>finish|0',
      ].sort(),
    )
    expect(reflexion.returns).toEqual([{ to: 'attempt', from: ['reflect'] }])
  })

  it('keeps the main line left when an earlier stop also skips ahead to it', () => {
    const skipping = layoutLines(region('A', 'A B C D', 'A>B A>C B>C C>D'))
    expect(seats(skipping)).toEqual(['A@0', 'B@0', 'C@0', 'D@0'])
    expect(ways(skipping).sort()).toEqual(['A>B|0', 'A>C|1', 'B>C|0', 'C>D|0'])
    expect(runPoints(skipping, { from: 'A', to: 'C', via: 1 })).toEqual([
      [0, 0],
      [1, 0],
      [1, 2],
      [0, 2],
    ])
    expect(runPoints(skipping, { from: 'A', to: 'B', via: 0 })).toEqual([
      [0, 0],
      [0, 1],
    ])
  })

  it('sets a stop only a way back reaches above the stop it leads to, off the main lane', () => {
    const mending = layoutLines(
      region('A', 'A check fix done', 'A>check check>done check~fix fix>check'),
    )
    expect(seats(mending)).toEqual(['A@0', 'fix@1', 'check@0', 'done@0'])
    expect(mending.returns).toEqual([{ to: 'fix', from: ['check'] }])
  })

  it('keeps the written order among the stops nothing leads to, after the start and all it reaches alone', () => {
    const fed = layoutLines(region('A', 'A x y B', 'A>B y>B x>B'))
    expect(seats(fed)).toEqual(['A@0', 'x@1', 'y@1', 'B@0'])
  })

  it('swings the main way on to a lane further right when the lane of its stop is taken on the way', () => {
    const blocked = layoutLines(region('A', 'A X R Y B', 'A>B A>X X>Y R>Y'))
    expect(seats(blocked)).toEqual(['A@0', 'B@0', 'X@1', 'R@1', 'Y@2'])
    expect(ways(blocked)).toEqual(['A>B|0', 'A>X|1', 'X>Y|2', 'R>Y|2'])
  })

  it('lets a line that skips ahead run down the lane of the stop it leaves when the lane it reaches is taken', () => {
    const skipping = layoutLines(region('A', 'A B X C D', 'A>B A>X B>C X>C C>D X>D'))
    expect(seats(skipping)).toEqual(['A@0', 'B@0', 'X@1', 'C@0', 'D@0'])
    expect(ways(skipping).slice(-2)).toEqual(['X>C|0', 'X>D|1'])
    expect(runPoints(skipping, skipping.runs.at(-1)!)).toEqual([
      [1, 2],
      [1, 4],
      [0, 4],
    ])
  })

  it('orders the return lanes and the stops on each by their rows, not by how the ways back were written', () => {
    const turning = layoutLines(region('A', 'A B C', 'A>B B>C C~B C~A B~A'))
    expect(turning.returns).toEqual([
      { to: 'A', from: ['B', 'C'] },
      { to: 'B', from: ['C'] },
    ])
  })

  it('hands a stop no stop leads to first to its earliest upstream stop, however the lines were written', () => {
    const late = layoutLines(region('A', 'A B X Y C', 'A>B A>X X>Y X>C A>C'))
    expect(seats(late)).toEqual(['A@0', 'B@0', 'X@2', 'Y@2', 'C@2'])
    expect(ways(late)).toEqual(['A>B|0', 'A>X|1', 'X>Y|2', 'A>C|1', 'X>C|3'])
  })

  it('lets two lines that join one stop share the lane it sits in', () => {
    const joined = layoutLines(region('A', 'A B S T C D', 'A>B A>S A>T B>C B>T C>D C>T'))
    expect(seats(joined)).toEqual(['A@0', 'B@0', 'C@0', 'D@0', 'T@2', 'S@2'])
    expect(ways(joined).slice(-2)).toEqual(['B>T|2', 'C>T|2'])
  })

  it('lets two lines that skip ahead from one stop share the lane it sits in', () => {
    const skipping = layoutLines(region('A', 'A B X C D E', 'A>B A>X B>C X>C C>D X>D D>E X>E'))
    expect(ways(skipping).slice(-3)).toEqual(['X>C|0', 'X>D|1', 'X>E|1'])
  })

  it('opens a lane right of both stops when neither lane is free: a line never runs on down a lane another line came in by', () => {
    const crowded = layoutLines(
      region('A', 'A B s0 s1 C P u T', 'A>B A>s0 A>s1 B>C C>P s1>u s1>T u>P P>T'),
    )
    expect(seats(crowded)).toEqual(['A@0', 'B@0', 'C@0', 's0@2', 's1@2', 'u@2', 'P@0', 'T@0'])
    expect(ways(crowded).slice(-2)).toEqual(['s1>T|3', 'u>P|0'])
  })

  it('sets the start in the first row, wherever it was written among the stops nothing leads to', () => {
    const mending = layoutLines(
      region('A', 'fix A check done', 'A>check check>done check~fix fix>check'),
    )
    expect(seats(mending)).toEqual(['A@0', 'fix@1', 'check@0', 'done@0'])
  })

  it('takes as the main way of a stop the first of its ways that leads to a stop of its own', () => {
    const shared = layoutLines(region('A', 'A B X C D', 'A>B A>X B>C X>C X>D'))
    expect(seats(shared)).toEqual(['A@0', 'B@0', 'X@1', 'C@0', 'D@1'])
  })

  it('keeps the lane of a stop for its main way even when a side way of it is laid out first', () => {
    const late = layoutLines(region('A', 'A B M X', 'A>M A>X B>M'))
    expect(seats(late)).toEqual(['A@0', 'X@1', 'B@1', 'M@0'])
    expect(ways(late)).toEqual(['A>X|1', 'A>M|0', 'B>M|0'])
  })

  it('ends a rail at the last stop it branches to, so its lane is free again below', () => {
    const freed = layoutLines(region('A', 'A s0 s1 B C k', 'A>B A>s0 A>s1 s1>B B>C B>k'))
    expect(seats(freed)).toEqual(['A@0', 's0@2', 's1@2', 'B@0', 'C@0', 'k@1'])
  })

  it('keeps the rails of two stops on lanes of their own where they run side by side', () => {
    const nested = layoutLines(region('A', 'A B C p q r s', 'A>B A>p A>q B>C B>r B>s'))
    expect(seats(nested)).toEqual(['A@0', 'B@0', 'C@0', 'r@2', 's@2', 'p@4', 'q@4'])
    expect(ways(nested)).toEqual(['A>B|0', 'B>C|0', 'B>r|1', 'B>s|1', 'A>p|3', 'A>q|3'])
  })

  it('reaches a stop that walks back to itself from itself', () => {
    const waiting = layoutLines(region('wait', 'wait', 'wait~wait'))
    expect(waiting.returns).toEqual([{ to: 'wait', from: ['wait'] }])
    expect(waiting.rows).toEqual([{ id: 'wait', lane: 0, slot: 0, span: 1, body: null }])
  })

  it('gives a body its own layout and the slots beneath its stop', () => {
    const each = layoutLines({
      start: 'take',
      stops: [
        { id: 'take', body: null },
        { id: 'each', body: region('kind', 'kind fix', 'kind>fix') },
        { id: 'finish', body: null },
      ],
      links: [
        { from: 'take', to: 'each', back: false },
        { from: 'each', to: 'finish', back: false },
      ],
    })
    expect(each.rows.map(row => [row.id, row.slot, row.span])).toEqual([
      ['take', 0, 1],
      ['each', 1, 3],
      ['finish', 4, 1],
    ])
    expect(each.span).toBe(5)
    expect(seats(each.rows[1]!.body!)).toEqual(['kind@0', 'fix@0'])
    expect(runPoints(each, each.runs[1]!)).toEqual([
      [0, 1],
      [0, 4],
    ])
  })
})

describe('what the layout answers outside the contract', () => {
  it('drops a line whose end is no stop and draws a repeated line once', () => {
    const loose = layoutLines(region('A', 'A B', 'A>B A>B A>gone gone>B B~A B~A B~gone'))
    expect(ways(loose)).toEqual(['A>B|0'])
    expect(loose.returns).toEqual([{ to: 'A', from: ['B'] }])
  })

  it('gives a line to a stop the layout does not hold no points', () => {
    const plain = layoutLines(region('A', 'A B', 'A>B'))
    expect(runPoints(plain, { from: 'A', to: 'gone', via: 0 })).toEqual([])
    expect(runPoints(plain, { from: 'gone', to: 'B', via: 0 })).toEqual([])
  })

  it('still gives every stop a row when the start is no stop', () => {
    const headless = region('gone', 'B A', 'A>B')
    expect(seats(layoutLines(headless)).map(seat => seat.split('@')[0])).toEqual(['A', 'B'])
  })
})
