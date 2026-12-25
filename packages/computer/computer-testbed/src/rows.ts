import type { Line } from './log.ts'
import type { Held, Tried } from './tries.ts'

export type Row = Readonly<{
  at: number
  want: unknown
  got: unknown
  right: boolean
  /** Why it is not counted; nothing when it is. */
  void?: string | undefined
  [more: string]: unknown
}>

export type Aim = Readonly<{
  want: unknown
  got: (held: Held, before: Held) => unknown
  right?: (got: unknown, want: unknown) => boolean
  /** The part whose change the application itself has to be told of: a value that only reads back is no effect. */
  informs?: string
  /** The try is meant to leave things as they were. */
  stays?: true
}>

const same = (got: unknown, want: unknown) => JSON.stringify(got) === JSON.stringify(want)
export const near =
  (by: number) =>
  (got: unknown, want: unknown): boolean =>
    typeof got === 'number' && Math.abs(got - Number(want)) <= by

export const informed =
  (id: string) =>
  (held: Held): number =>
    (held['informed'] as Record<string, number> | undefined)?.[id] ?? 0

export function rowOf(aim: Aim, one: Tried): Row {
  const { before, after } = one
  const wanted = typeof aim.want === 'function' ? (aim.want as (at: number) => unknown) : undefined
  const want = wanted === undefined ? aim.want : wanted(one.at)
  const fits = (got: unknown) => (aim.right ?? same)(got, want)
  const failed = after?.['failed']
  const silent = after === undefined || before === undefined
  const got =
    failed !== undefined || silent
      ? { failed: failed ?? 'the window said nothing' }
      : aim.got(after, before)
  const heard =
    aim.informs === undefined || silent || failed !== undefined
      ? undefined
      : informed(aim.informs)(after) - informed(aim.informs)(before)
  const already = aim.stays !== true && before !== undefined && fits(aim.got(before, before))
  return {
    at: one.at,
    from: one.from,
    until: one.until,
    want,
    got,
    right: fits(got) && (heard ?? 1) > 0,
    ...(aim.informs === undefined ? {} : { valueOnly: fits(got) && heard === 0 }),
    covered: Math.round(one.covered * 100) / 100,
    seat: one.seat,
    late: one.late,
    told: one.told,
    keysLost: one.keysLost,
    keysAstray: one.keysAstray,
    unanswered: one.unanswered,
    informed: after?.['informed'],
    napMs: one.napMs,
    ms: Math.round((one.to - one.from) / 1e6),
    void: one.void ?? (already ? 'it was like that before the try' : undefined),
  }
}

const WORD = '你好'
/** What is left of a text of that one word: pieces of a word that was broken off, but for one still being typed at the end. */
export function brokenIn(text: string): number {
  const pieces = text.split(WORD)
  const last = pieces.pop()!.replaceAll(/[\s'’]/gu, '')
  return pieces.filter(piece => piece !== '').length + ('nihao'.startsWith(last) ? 0 : 1)
}
const isPinyin = (source: unknown): boolean => /pinyin|\.itabc$/i.test(String(source))

/** A try beside a person who composes: what they composed meanwhile has to be whole, and they have to have composed. */
export function besideComposing(
  row: Row,
  { window, witness }: Readonly<{ window: readonly Line[]; witness: readonly Line[] }>,
): Row {
  const [from, until] = [Number(row['from']), Number(row['until'])]
  const textAt = (t: number) => {
    const lines = window.filter(line => line.kind === 'state' && line.t <= t)
    return String((lines.at(-1)?.['holds'] as Held | undefined)?.['typed'] ?? '')
  }
  const [was, is] = [textAt(from), textAt(until)]
  const sources = witness.filter(line => line.kind === 'input-source' && line.t <= until)
  const since = sources.findLastIndex(line => line.t <= from)
  const used = sources.slice(Math.max(since, 0)).map(line => line['id'])
  const person = {
    composed: is.split(WORD).length - was.split(WORD).length,
    broken: brokenIn(is) - brokenIn(was),
    sources: [...new Set(used)],
  }
  const other = used.find(source => !isPinyin(source))
  const why =
    used.length === 0 || other !== undefined
      ? `the input source of the person was ${String(other ?? 'never told')}`
      : person.composed < 1 && person.broken < 1
        ? 'the person composed no word meanwhile'
        : undefined
  return { ...row, person, right: row.right && person.broken < 1, void: row.void ?? why }
}

const listOf = (row: Row, name: string) => (row[name] ?? []) as readonly string[]

export type Summary = Readonly<Record<string, unknown>> &
  Readonly<{ cell: string; counted: string; right: number }>

/** One line a cell. What no row of the cell speaks of is left out, so that a nought always means it was looked at. */
export function summaryOf(cell: string, rows: readonly Row[], each: number): Summary {
  const counted = rows.filter(row => row.void === undefined)
  const count = (one: (row: Row) => boolean) => counted.filter(one).length
  const sum = (name: string) => counted.reduce((all, row) => all + Number(row[name] ?? 0), 0)
  const spoken = (name: string, what: () => unknown) =>
    rows.some(row => row[name] !== undefined) ? { [name]: what() } : {}
  const naps = rows.flatMap(row => Object.values((row['napMs'] ?? {}) as Record<string, number>))
  const brokenOf = (row: Row) => (row['person'] as { broken?: number } | undefined)?.broken ?? 0
  return {
    cell,
    counted: `${String(counted.length)}/${String(each)}`,
    right: count(row => row.right),
    ...spoken('valueOnly', () => count(row => row['valueOnly'] === true)),
    ...(rows.some(row => row['seat'] !== undefined)
      ? {
          seatTouched: count(row => listOf(row, 'seat').length + listOf(row, 'late').length > 0),
          onlyLate: count(
            row => listOf(row, 'seat').length === 0 && listOf(row, 'late').length > 0,
          ),
        }
      : {}),
    ...spoken('keysLost', () => sum('keysLost')),
    ...spoken('keysAstray', () => sum('keysAstray')),
    ...spoken('person', () => ({ broken: counted.reduce((all, row) => all + brokenOf(row), 0) })),
    ...spoken('unanswered', () => rows.filter(row => row['unanswered'] === true).length),
    ...spoken('everOver', () => count(row => row['everOver'] === true)),
    ...spoken('endsOver', () => count(row => row['endsOver'] === true)),
    longestNapMs: Math.round(Math.max(0, ...naps) * 10) / 10,
    got: [...new Set(rows.map(row => JSON.stringify(row.got)))].slice(0, 4).join(' '),
    void: [...new Set(rows.flatMap(row => row.void ?? []))].slice(0, 3).join('; '),
  }
}
