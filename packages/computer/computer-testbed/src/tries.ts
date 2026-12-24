import { countKeys } from './keys.ts'
import type { Line } from './log.ts'
import { judgeSeat, longestNaps, SEAT_PARTS } from './verdict.ts'

/** A window can come up for one frame of 16.7 ms: a try the witness slept through for this long says nothing. */
export const LONGEST_NAP_MS = 15
/** After a try only what stays is looked for, a front or a keyboard somebody took, so the witness may blink. */
const LONGEST_NAP_AFTER_MS = 100

const THREADS = ['windows', 'keyboard', 'main']

export type Held = Readonly<Record<string, unknown>>

export type Evidence = Readonly<{
  acts: readonly Line[]
  witness: readonly Line[]
  subject: readonly Line[]
  window: readonly Line[]
  typed: readonly Line[]
  person: number
  work?: number
  /** The system may refuse to say who has the keyboard: then the person's own window is the only one to tell. */
  mayNotAnswer?: true
}>

export type Tried = Readonly<{
  at: number
  from: number
  to: number
  /** When the next try began, or the last one had been watched for long enough; `late` is what happened up to then. */
  until: number
  covered: number
  before: Held | undefined
  after: Held | undefined
  seat: readonly string[]
  late: readonly string[]
  told: number
  keysLost: number
  keysAstray: number
  unanswered: boolean
  napMs: Readonly<Record<string, number>>
  void: string | undefined
}>

export const heldAt = (lines: readonly Line[], t: number): Held | undefined =>
  lines.findLast(line => (line.kind === 'state' || line.kind === 'reset') && line.t <= t)?.[
    'holds'
  ] as Held | undefined

function lostAt({ typed, window }: Evidence): readonly number[] {
  const sent = typed.filter(line => line.kind === 'typed')
  return countKeys(typed, window).lost.map(at => sent[at]!.t)
}

export function wasSetBack(
  { acts, subject, window }: Pick<Evidence, 'acts' | 'subject' | 'window'>,
  since: number,
  from: number,
): boolean {
  const between = (line: Line) => line.t > since && line.t <= from
  const ordered = acts.filter(line => line.kind === 'ordered' && between(line))
  const done = [...subject, ...window]
    .filter(line => line.kind === 'reset' && between(line))
    .map(line => line['n'])
  return ordered.every(line => done.includes(line['n']))
}

/** Whether the last word of the witness before a try has this part of the seat with somebody else. */
function elsewhere({ witness, person }: Evidence, part: 'front' | 'keyboard', from: number) {
  const last = witness.findLast(line => line.kind === part && line.t <= from)
  return last !== undefined && last['pid'] !== person
}

function wentUnanswered(witness: readonly Line[], from: number, until: number): boolean {
  const answers = witness.filter(line => line.kind === 'keyboard-answers' && line.t <= until)
  const since = answers.findLastIndex(line => line.t <= from)
  return answers.slice(Math.max(since, 0)).some(line => line['yes'] === false)
}

/** Our own setting back changes the order of the windows here, so the order is the one part that is not judged. */
function afterwards({ acts, witness, window, person }: Evidence, to: number, until: number) {
  const { disturbances } = judgeSeat({
    lines: witness,
    window,
    person,
    from: to + 1,
    to: until,
    longestGapMs: Infinity,
  })
  const setting = acts.find(line => line.kind === 'ordered' && line.t > to)?.t ?? Infinity
  const when = (t: number) => (t < setting ? 'after it' : 'while the next was set up')
  const back = acts.filter(line => line.kind === 'gave-back' && line.t > to && line.t <= until)
  return [
    ...disturbances
      .filter(({ part }) => part !== 'order')
      .map(({ part, what, t }) => `${when(t)}, ${part}: ${what}`),
    ...back.map(({ t }) => `${when(t)}, front: it had to be given back to the person`),
  ]
}

const longestOf = (naps: Readonly<Record<string, number>>): number =>
  Math.max(...Object.values(naps))

type Bounds = Readonly<{ since: number; from: number; to: number; until: number | undefined }>

function whyNothing(evidence: Evidence, { since, from, to, until }: Bounds): string | undefined {
  const { witness, mayNotAnswer } = evidence
  const heard = new Set(witness.map(line => (line.kind === 'windows' ? 'order' : line.kind)))
  const silent = SEAT_PARTS.filter(
    part => !heard.has(part) && !(part === 'keyboard' && mayNotAnswer === true),
  )
  const naps = longestNaps(witness, from, to)
  const absent = THREADS.filter(thread => !(thread in naps))
  const during = longestOf(naps)
  const after = until === undefined ? 0 : longestOf(longestNaps(witness, to, until))
  const reasons: readonly (readonly [boolean, string])[] = [
    [elsewhere(evidence, 'front', from), 'the person did not have the front to begin with'],
    [
      mayNotAnswer !== true && elsewhere(evidence, 'keyboard', from),
      'the person did not have the keyboard to begin with',
    ],
    [!wasSetBack(evidence, since, from), 'the window was not set back'],
    [silent.length > 0, `the witness never had a word on the ${silent.join(', ')}`],
    [absent.length > 0, `no word that the witness was awake to the ${absent.join(', ')}`],
    [until === undefined, 'nobody watched for long enough after it'],
    [
      mayNotAnswer !== true && wentUnanswered(witness, from, until ?? to),
      'the system would not say who has the keyboard',
    ],
    [during > LONGEST_NAP_MS, `the witness slept for ${during.toFixed(1)} ms`],
    [after > LONGEST_NAP_AFTER_MS, `the witness slept for ${after.toFixed(1)} ms after it`],
  ]
  return reasons.find(([holds]) => holds)?.[1]
}

const windowsOf = ({ witness, person, work }: Evidence): ReadonlySet<number> =>
  new Set(
    witness
      .filter(line => line.kind === 'windows')
      .flatMap(line => line['windows'] as readonly (readonly [number, number])[])
      .filter(([id, pid]) => pid === person && (work === undefined || id === work))
      .map(([id]) => id),
  )

export function judgeTries(evidence: Evidence): readonly Tried[] {
  const { acts, witness, subject, window, person, work } = evidence
  const lost = lostAt(evidence)
  const mine = windowsOf(evidence)
  let since = (acts[0]?.t ?? 0) - 1
  return acts
    .filter(line => line.kind === 'try')
    .flatMap(start => {
      const end = acts.find(line => line.kind === 'tried' && line.t > start.t)
      if (end === undefined) return []
      const [from, to] = [start.t, end.t]
      const next = acts.find(({ kind, t }) => t > to && (kind === 'try' || kind === 'watched'))
      const until = next?.t ?? to
      const within = (last: number) => (line: Line) => line.t >= from && line.t <= last
      const seat = judgeSeat({ lines: witness, window, person, from, to, longestGapMs: Infinity })
      const failed = acts.find(line => line.kind === 'failed' && within(to)(line))
      const nothing = whyNothing(evidence, { since, from, to, until: next?.t })
      since = to
      const tried: Tried = {
        at: Number(start['at']),
        from,
        to,
        until,
        covered: Number(start['covered']),
        before: heldAt(subject, from),
        after: failed === undefined ? heldAt(subject, to) : { failed: failed['why'] },
        seat: seat.disturbances.map(({ part, what }) => `${part}: ${what}`),
        late: afterwards(evidence, to, until),
        told: witness.filter(
          line =>
            line.kind === 'order-told' && within(to)(line) && !mine.has(Number(line['window'])),
        ).length,
        keysLost: lost.filter(t => t >= from && t < until).length,
        keysAstray:
          work === undefined
            ? 0
            : window.filter(
                line =>
                  line.kind === 'key' && within(until)(line) && (line['window'] ?? work) !== work,
              ).length,
        unanswered: wentUnanswered(witness, from, until),
        napMs: longestNaps(witness, from, to),
        void: nothing,
      }
      return [tried]
    })
}
