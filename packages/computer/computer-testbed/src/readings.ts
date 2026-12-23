import type { Line } from './log.ts'
import type { Row } from './rows.ts'
import { heldAt, wasSetBack } from './tries.ts'
import { longestNaps } from './verdict.ts'

const NS = 1e6
/** Only how things stood in the end is read here, so the witness may blink, but not look away. */
const LONGEST_BLINK_MS = 100

export type Stopping = Readonly<{
  at: number
  pressed: number
  /** Whether it had typed at all, and whether it was still at it when stop was pressed. */
  begun: boolean
  running: boolean
  keys: readonly Line[]
  heard: Line | undefined
}>

export function stoppedRow({ at, pressed, begun, running, keys, heard }: Stopping): Row {
  const late = keys.filter(line => line.t > pressed)
  const last = late.at(-1)
  return {
    at,
    want: 'one key at the most',
    got: {
      keysAfter: late.length,
      lastMs: last === undefined ? 0 : (last.t - pressed) / NS,
      heardMs: heard === undefined ? undefined : (heard.t - pressed) / NS,
    },
    right: heard !== undefined && late.length <= 1,
    void: !begun
      ? 'it had not typed three keys'
      : running
        ? undefined
        : 'it was done before stop was pressed',
  }
}

/** Whether SwiftUI gives itself away by its kind of part. No structure at all is no answer to that. */
export function hostingRow(acts: readonly Line[]): Row {
  const parts = acts.find(line => line.kind === 'tree')?.['parts'] as
    | readonly Readonly<Record<string, unknown>>[]
    | undefined
  const found = (parts ?? []).filter(part => part['subrole'] === 'AXHostingView').length
  const read = parts !== undefined && parts.length > 0
  return {
    at: 0,
    want: 'AXHostingView somewhere',
    got: read ? found : { failed: 'no structure was read' },
    right: found > 0,
    parts,
    void: read ? undefined : 'no structure was read',
  }
}

/** Where a new window came to lie against that of the person, by every order the witness saw it in. */
/** Whether a line is of the time of this one try: an earlier round may have had a window or a file of the same name. */
export const within = ({ from, until }: Row, { t }: Line): boolean =>
  t >= Number(from) && t <= Number(until)

export function landedRow(
  row: Row,
  witness: readonly Line[],
  { opened, work }: Readonly<{ opened: number | undefined; work: number }>,
): Row {
  const over = witness
    .filter(line => line.kind === 'windows' && within(row, line))
    .map(line => (line['windows'] as readonly (readonly [number, number])[]).map(([id]) => id))
    .filter(ids => opened !== undefined && ids.includes(opened) && ids.includes(work))
    .map(ids => ids.indexOf(opened!) < ids.indexOf(work))
  if (over.length === 0)
    return { ...row, void: row.void ?? 'the witness never saw the new window beside the other' }
  return { ...row, everOver: over.includes(true), endsOver: over.at(-1) }
}

export type GivingBack = Readonly<{
  acts: readonly Line[]
  witness: readonly Line[]
  subject: readonly Line[]
  window: readonly Line[]
  person: number
  target: number
  /** The way that is known to bring something up: where it brings nothing up, the silence of the other means nothing. */
  pulls?: true
}>

const countAt = (lines: readonly Line[], t: number, name: string): number =>
  Number(heldAt(lines, t)?.[name] ?? Number.NaN)
const frontAt = (witness: readonly Line[], t: number): number =>
  Number(witness.findLast(line => line.kind === 'front' && line.t <= t)?.['pid'])

function whyNotGiven(given: GivingBack, since: number, from: number, giving: Line | undefined) {
  const { witness, window, person, target } = given
  const reasons: readonly (readonly [boolean, string])[] = [
    [!wasSetBack(given, since, from), 'the windows were not set back'],
    [countAt(window, from, 'open') !== 0, 'the windows of the person had not been put away'],
    [frontAt(witness, from) !== person, 'the person was not in front to begin with'],
    [
      giving === undefined || frontAt(witness, giving.t) !== target,
      'the target never took the front',
    ],
  ]
  return reasons.find(([holds]) => holds)?.[1]
}

/** The front given back to a person who has no window open: whether they have it again, and what came up with it. */
export function givenBackRows(given: GivingBack): readonly Row[] {
  const { acts, witness, window, person, pulls } = given
  let since = (acts[0]?.t ?? 0) - 1
  return acts
    .filter(line => line.kind === 'try')
    .flatMap(start => {
      const end = acts.find(line => line.kind === 'tried' && line.t > start.t)
      if (end === undefined) return []
      const [from, to] = [start.t, end.t]
      const giving = acts.find(line => line.kind === 'giving' && line.t > from && line.t < to)
      const after = (line: Line) => line.t >= (giving?.t ?? from) && line.t <= to
      const papers = countAt(window, to, 'papers') - countAt(window, from, 'papers')
      const opens = window
        .filter(line => line.kind === 'state' && after(line))
        .map(line => Number((line['holds'] as Readonly<Record<string, unknown>>)['open']))
      const open = Math.max(countAt(window, to, 'open'), ...opens)
      const isBack = frontAt(witness, to) === person
      const back = witness.find(
        line => line.kind === 'front' && after(line) && line['pid'] === person,
      )
      const napMs = longestNaps(witness, from, to)
      const longest = Math.max(...Object.values(napMs))
      const nothing = whyNotGiven(given, since, from, giving)
      since = to
      return [
        {
          at: Number(start['at']),
          want: pulls === true ? 'something comes up' : { front: 'person', open: 0, papers: 0 },
          got: { front: isBack ? 'person' : 'somebody else', open, papers },
          right: pulls === true ? open > 0 : isBack && open === 0 && papers === 0,
          backMs: back === undefined || giving === undefined ? undefined : (back.t - giving.t) / NS,
          napMs,
          void:
            nothing ??
            (longest > LONGEST_BLINK_MS
              ? `the witness slept for ${longest.toFixed(1)} ms`
              : undefined),
        },
      ]
    })
}
