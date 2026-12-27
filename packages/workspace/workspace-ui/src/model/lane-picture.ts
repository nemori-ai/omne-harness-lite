import type { WorkspaceCopyBody, WorkspaceCopyMarkBody } from '@omne-harness/workspace-protocol'
import { isClosed } from './copies-book.ts'

export type LaneMark = Readonly<{ key: string; at: number; kind: 'in' | 'out' | 'clash' }>
/** In columns from the left. `to`: where its line ends; one still under way goes on to `now`. */
export type LanePlace = Readonly<{
  copy: string
  from: number
  to: number
  marks: readonly LaneMark[]
}>
export type LanePicture = Readonly<{ now: number; columns: number; places: readonly LanePlace[] }>

const MOST_COLUMNS = 20
const FEWEST_COLUMNS = 6
const COLUMNS_STEP = 4

type Kind = 'start' | WorkspaceCopyMarkBody['kind']
type Event = Readonly<{ copy: string; atMs: number; kind: Kind; key: string }>

const DRAWN = { took: 'in', landed: 'out', 'sent-back': 'clash' } as const
const ORDER: readonly Kind[] = ['start', 'landed', 'took', 'sent-back']
/** What several lines do for one cause stands in one column. */
const SHARED: ReadonlySet<Kind> = new Set<Kind>(['start', 'took'])

const eventsOf = (copy: WorkspaceCopyBody): readonly Event[] => [
  { copy: copy.copy, atMs: copy.startedAtMs, kind: 'start', key: 'start' },
  ...(copy.kind === 'own' ? copy.marks : []).map(({ atMs, kind }, at) => ({
    copy: copy.copy,
    atMs,
    kind,
    key: `${kind}-${String(at)}`,
  })),
]

function columnsOf(events: readonly Event[]): readonly (readonly Event[])[] {
  const columns: Event[][] = []
  for (const event of events) {
    const last = columns.at(-1)
    const joins =
      SHARED.has(event.kind) &&
      last?.[0]?.kind === event.kind &&
      last.every(({ copy }) => copy !== event.copy)
    if (joins) last.push(event)
    else columns.push([event])
  }
  return columns
}

export const isUnderWay = ({ stage }: WorkspaceCopyBody): boolean => {
  const kind = typeof stage === 'string' ? stage : stage.kind
  return kind !== 'done' && kind !== 'closed'
}

/** Where everything stands on the lines, in the order it happened. The oldest move together when there is no room. */
export function lanePicture(copies: readonly WorkspaceCopyBody[]): LanePicture {
  const events = copies
    .flatMap(eventsOf)
    .toSorted(
      (one, other) => one.atMs - other.atMs || ORDER.indexOf(one.kind) - ORDER.indexOf(other.kind),
    )
  const columns = columnsOf(events)
  const dropped = Math.max(0, columns.length - MOST_COLUMNS)
  const now = columns.length - dropped + 1
  const at = new Map(
    columns.flatMap((column, index) => column.map(event => [event, Math.max(0, index - dropped)])),
  )
  const places = copies.map((copy): LanePlace => {
    const own = events.filter(event => event.copy === copy.copy)
    const [start = 0, ...others] = own.map(event => at.get(event) ?? 0)
    const landed = own.findLast(({ kind }) => kind === 'landed')
    const end = landed === undefined ? Math.max(start, ...others) + 1 : (at.get(landed) ?? 0)
    return {
      copy: copy.copy,
      from: start,
      to: isUnderWay(copy) ? now : end,
      marks: own.flatMap(event =>
        event.kind === 'start'
          ? []
          : [{ key: event.key, at: at.get(event) ?? 0, kind: DRAWN[event.kind] }],
      ),
    }
  })
  const room = Math.ceil((now + 1) / COLUMNS_STEP) * COLUMNS_STEP
  return { now, columns: Math.max(FEWEST_COLUMNS, room), places }
}

/** The lines that went on at the same time, with what is still under way; without that, the last that did. */
export function batchOf(copies: readonly WorkspaceCopyBody[]): readonly WorkspaceCopyBody[] {
  const open = copies.filter(copy => !isClosed(copy))
  const latest = copies.toSorted((one, other) => other.changedAtMs - one.changedAtMs).slice(0, 1)
  const batch = new Set(open.length > 0 ? open : latest)
  const began = (): number => Math.min(...[...batch].map(({ startedAtMs }) => startedAtMs))
  for (let before = -1; before !== batch.size;) {
    before = batch.size
    const from = began()
    for (const copy of copies) if (copy.changedAtMs >= from) batch.add(copy)
  }
  return [...batch].toSorted(
    (one, other) => one.startedAtMs - other.startedAtMs || (one.copy < other.copy ? -1 : 1),
  )
}
