import type { Line } from './log.ts'

export const SEAT_PARTS = [
  'order',
  'front',
  'keyboard',
  'input-source',
  'pointer',
  'pasteboard',
] as const
export type SeatPart = (typeof SEAT_PARTS)[number]

export type Claim = Readonly<{ part: SeatPart; name: string; from: number; to: number }>

export type Disturbance = Readonly<{
  part: SeatPart
  t: number
  what: string
  by: number | null
  claimed: string | null
}>

export type Verdict = Readonly<{
  /** Whether the witness saw enough of the run for its silence to mean anything. */
  awake: boolean
  blind: readonly Readonly<{ from: number; to: number }>[]
  disturbances: readonly Disturbance[]
}>

export type Watched = Readonly<{
  lines: readonly Line[]
  /** What the person's own window wrote: it feels the loss of the keyboard or of its place without the witness. */
  window?: readonly Line[]
  person: number
  from: number
  to: number
  claims?: readonly Claim[]
  /** A silence of the witness longer than this is a stretch it did not see. */
  longestGapMs?: number
}>

type Window = Readonly<{ id: number; pid: number }>
type Finding = Omit<Disturbance, 't' | 'claimed'>
type Judge = (line: Line) => Finding | undefined

const NS_PER_MS = 1e6
const SOURCES: Readonly<Record<string, SeatPart>> = {
  windows: 'order',
  front: 'front',
  keyboard: 'keyboard',
  'input-source': 'input-source',
  pointer: 'pointer',
  pasteboard: 'pasteboard',
}

const holder = (part: SeatPart, person: number): Judge => {
  return line => {
    const pid = Number(line['pid'])
    return pid === person ? undefined : { part, what: `${part} went to ${String(pid)}`, by: pid }
  }
}

const unchanged = (part: SeatPart, field: (line: Line) => string): Judge => {
  let first: string | undefined
  return line => {
    const now = field(line)
    if (first === undefined) first = now
    if (now === first) return undefined
    const what = `${part} went from ${first} to ${now}`
    first = now
    return { part, what, by: null }
  }
}

function inputMethods(lines: readonly Line[]): ReadonlySet<number> {
  const named = lines.filter(line => line.kind === 'application')
  const methods = named.filter(
    line =>
      /(?:^|\.)inputmethod\./i.test(String(line['bundle'] ?? '')) ||
      String(line['path'] ?? '').includes('/Input Methods/'),
  )
  return new Set(methods.map(line => Number(line['pid'])))
}

/** Whose place in front of others is new. The candidates an input method shows over what is typed are the person's own. */
function orderJudge(person: number, methods: ReadonlySet<number>): Judge {
  let before: readonly Window[] | undefined
  return line => {
    const now = (line['windows'] as readonly (readonly [number, number])[])
      .filter(([, pid]) => !methods.has(pid))
      .map(([id, pid]) => ({ id, pid }))
    const was = before
    before = now
    if (was === undefined) return undefined
    const risen = overtaker(was, now) ?? intruder(was, now, person)
    if (risen === undefined) return undefined
    const over =
      now.findIndex(each => each.id === risen.id) < now.findIndex(each => each.pid === person)
    const place = now.findIndex(each => each.id === risen.id)
    const old = was.findIndex(each => each.id === risen.id)
    const passed = now
      .slice(place + 1)
      .filter(each => was.slice(0, Math.max(old, 0)).some(one => one.id === each.id))
    const amongItsOwn = passed.every(each => each.pid === risen.pid)
    if (!over && amongItsOwn) return undefined
    const where = over ? 'over that of the person' : 'over others behind that of the person'
    return {
      part: 'order',
      what: `window ${String(risen.id)} came forward ${where}`,
      by: risen.pid,
    }
  }
}

function overtaker(was: readonly Window[], now: readonly Window[]): Window | undefined {
  const place = new Map(was.map((window, at) => [window.id, at]))
  let deepest = -1
  const kept = now.filter(window => place.has(window.id))
  for (const [at, window] of kept.entries()) {
    const old = place.get(window.id)!
    if (old < deepest) return kept.slice(0, at).find(above => place.get(above.id)! > old)
    deepest = old
  }
  return undefined
}

function intruder(
  was: readonly Window[],
  now: readonly Window[],
  person: number,
): Window | undefined {
  const known = new Set(was.map(window => window.id))
  const mine = now.findIndex(window => window.pid === person)
  return now.slice(0, Math.max(mine, 0)).find(window => !known.has(window.id))
}

function judges(person: number, lines: readonly Line[]): Readonly<Record<string, Judge>> {
  return {
    windows: orderJudge(person, inputMethods(lines)),
    front: holder('front', person),
    keyboard: holder('keyboard', person),
    'input-source': unchanged('input-source', line => String(line['id'])),
    pointer: unchanged('pointer', line => `${String(line['x'])},${String(line['y'])}`),
    pasteboard: unchanged('pasteboard', line => String(line['count'])),
  }
}

function claimedBy(claims: readonly Claim[], part: SeatPart, t: number): string | null {
  return claims.find(claim => claim.part === part && claim.from <= t && t <= claim.to)?.name ?? null
}

function silences(lines: readonly Line[], from: number, to: number) {
  const moments = new Map<string, number[]>()
  for (const line of lines) {
    if (line.kind !== 'awake') continue
    const thread = String(line['of'] ?? '')
    if (!moments.has(thread)) moments.set(thread, [from])
    if (line.t > from && line.t < to) moments.get(thread)!.push(line.t)
  }
  if (moments.size === 0) moments.set('', [from])
  return [...moments].map(([thread, starts]) => ({
    thread,
    stretches: starts.map((start, at) => ({ from: start, to: starts[at + 1] ?? to })),
  }))
}

function blindStretches({ lines, from, to, longestGapMs = 100 }: Watched) {
  return silences(lines, from, to)
    .flatMap(({ stretches }) => stretches)
    .filter(stretch => stretch.to - stretch.from > longestGapMs * NS_PER_MS)
}

export function longestNaps(
  lines: readonly Line[],
  from: number,
  to: number,
): Readonly<Record<string, number>> {
  return Object.fromEntries(
    silences(lines, from, to).map(({ thread, stretches }) => [
      thread,
      Math.max(...stretches.map(stretch => stretch.to - stretch.from)) / NS_PER_MS,
    ]),
  )
}

/** Its first word on each part of the seat is how the person had it. */
export function judgeSeat(watched: Watched): Verdict {
  const { lines, person, from, to, claims = [] } = watched
  const judging = judges(person, lines)
  const disturbances: Disturbance[] = []
  const heard = new Set<SeatPart>()
  for (const line of lines) {
    const part = SOURCES[line.kind]
    if (part === undefined || line.t > to) continue
    heard.add(part)
    const found = judging[line.kind]?.(line)
    if (found !== undefined && line.t >= from)
      disturbances.push({ ...found, t: line.t, claimed: claimedBy(claims, part, line.t) })
  }
  for (const line of watched.window ?? []) {
    if (line.kind !== 'lost' || line.t < from || line.t > to) continue
    const part = line['part'] as SeatPart
    const what = `the window of the person lost ${part}`
    disturbances.push({ part, what, by: null, t: line.t, claimed: claimedBy(claims, part, line.t) })
  }
  disturbances.sort((one, other) => one.t - other.t)
  const blind = blindStretches(watched)
  return {
    awake: blind.length === 0 && SEAT_PARTS.every(part => heard.has(part)),
    blind,
    disturbances,
  }
}

/** The claims nobody saw come true: a witness that misses one of these proves nothing by its silence. */
export function missedClaims(verdict: Verdict, claims: readonly Claim[]): readonly Claim[] {
  return claims.filter(
    claim =>
      !verdict.disturbances.some(
        found => found.part === claim.part && found.t >= claim.from && found.t <= claim.to,
      ),
  )
}
