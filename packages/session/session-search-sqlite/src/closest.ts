import {
  createJudge,
  weightOf,
  type Closest,
  type ClosestRequest,
  type IndexDocument,
} from '@omne-harness/session-search'
import type { Handle, Handles } from './handles.ts'
import { ALL, matchOf, type Vocabulary } from './match.ts'
import { docOf } from './numbers.ts'
import type { StoreCandidates, StoreStamp } from './reading.ts'

export type StoreClosestRequest = Omit<ClosestRequest, 'tenant' | 'sessions' | 'known'> &
  Readonly<{ tenant: string; sessions: readonly string[] | null; known: StoreStamp | null }>
export type StoreClosest = Pick<StoreCandidates, 'stamp' | 'covered' | 'rows'> &
  Pick<Closest, 'pieces' | 'holding'>

/** Rows gone through to find those with the most telling pieces: the rarest pieces bring theirs in
 * first, and what the common ones add is seen when the text is read. */
const MOST_LISTED = 60_000
/** Of those, how many are measured for their length before the closest are read. */
const MOST_MEASURED = 4000
/** From about this many bytes on a text is long: a shorter one gains little by being short. */
const LONG_BYTES = 10_000
/** Past this many sessions their marks are not asked of the index but of the rows found. */
const MOST_MARKED = 64

type Asked = Readonly<{ match: string; weight: number; holding: number }>
type Scope = Readonly<{ marked: readonly number[] | null; checked: readonly number[] | null }>

const scoped = (ordinals: readonly number[] | null): Scope =>
  ordinals === null || ordinals.length <= MOST_MARKED
    ? { marked: ordinals, checked: null }
    : { marked: null, checked: ordinals }

function listed(asked: readonly Asked[]): readonly Asked[] {
  const rarest = asked.filter(({ holding }) => holding > 0).sort((a, b) => a.holding - b.holding)
  let rows = 0
  return rarest.filter(({ holding }, at) => (rows += holding) <= MOST_LISTED || at === 0)
}

// The days of the row numbers are not asked for: the time of a row is, where a window is given.
function topOf(
  handles: Handles,
  handle: Handle,
  { window, limit }: StoreClosestRequest,
  checked: Scope['checked'],
  asked: readonly Asked[],
): readonly bigint[] {
  if (asked.length === 0) return []
  const one = 'SELECT rowid AS id, ? AS weight FROM grams WHERE grams MATCH ?'
  const narrowed = checked !== null || window.from !== null || window.to !== null
  const where = [
    'd.at >= ? AND d.at <= ?',
    ...(checked === null ? [] : ['d.session IN (SELECT value FROM json_each(?))']),
  ].join(' AND ')
  const held = `SELECT f.id AS id, sum(f.weight) AS weight FROM (${asked.map(() => one).join(' UNION ALL ')}) f${
    narrowed ? ` JOIN doc d ON d.id = f.id WHERE ${where}` : ''
  } GROUP BY f.id ORDER BY weight DESC, f.id DESC LIMIT ${String(MOST_MEASURED)}`
  // A long text holds many words by its length alone. How long one is, is read without the text.
  const sql = `SELECT c.id AS id FROM (${held}) c JOIN text t ON t.id = c.id
    ORDER BY c.weight / (${String(LONG_BYTES)} + octet_length(t.document)) DESC, c.id DESC LIMIT ?`
  const terms = asked.flatMap(({ weight, match }) => [weight, match])
  const bounds = [BigInt(window.from ?? 0), BigInt(window.to ?? Number.MAX_SAFE_INTEGER)]
  const kept = checked === null ? [] : [JSON.stringify(checked)]
  const args = [...terms, ...(narrowed ? [...bounds, ...kept] : []), limit]
  return handles
    .statement(handle, sql)
    .all(...args)
    .map(row => row['id'] as bigint)
}

/** The newest rows of all, for pieces too common for the index to say where they are. */
function newestOf(
  handles: Handles,
  handle: Handle,
  narrowing: string | typeof ALL,
  limit: number,
): readonly bigint[] {
  const [sql, args] =
    narrowing === ALL
      ? ['SELECT id FROM doc ORDER BY id DESC LIMIT ?', []]
      : ['SELECT rowid AS id FROM grams WHERE grams MATCH ? ORDER BY rowid DESC LIMIT ?', [narrowing]]
  return handles
    .statement(handle, sql)
    .all(...args, limit)
    .map(row => row['id'] as bigint)
}

export function closestRows(
  handles: Handles,
  handle: Handle,
  request: StoreClosestRequest,
  ordinals: readonly number[] | null,
  vocabulary: Vocabulary,
): Omit<StoreClosest, 'stamp' | 'covered'> {
  const { marked, checked } = scoped(ordinals)
  const { narrowing, pieces, spec, window, limit } = request
  const count = (match: string): number =>
    Number(
      handles.statement(handle, 'SELECT count(*) AS n FROM grams WHERE grams MATCH ?').get(match)![
        'n'
      ],
    )
  const within = matchOf(narrowing, marked, vocabulary)
  const total =
    within === null
      ? 0
      : within === ALL
        ? Number(handles.statement(handle, 'SELECT count(*) AS n FROM doc').get()!['n'])
        : count(within)
  const found = pieces.map(({ plan }) => {
    const match = matchOf({ kind: 'and', of: [plan, narrowing] }, marked, vocabulary)
    const alone = matchOf(plan, null, vocabulary)
    if (alone === ALL) return { match: null, holding: total === 0 ? 0 : null }
    return match === null || match === ALL
      ? { match: null, holding: 0 }
      : { match, holding: count(match) }
  })
  const holding = found.map(one => one.holding)
  const weighed = pieces.map(({ piece }, at) => ({
    piece,
    weight: weightOf(total, holding[at] ?? total),
  }))
  const asked = found.flatMap(({ match, holding }, at) =>
    match === null ? [] : [{ match, holding, weight: weighed[at]!.weight }],
  )
  const telling = listed(asked)
  const ids =
    telling.length > 0
      ? topOf(handles, handle, request, checked, telling)
      : holding.includes(null) && within !== null
        ? newestOf(handles, handle, within, limit)
        : []
  const judge = createJudge({ ...spec, content: { kind: 'closest', pieces: weighed } })!
  const row = handles.statement(
    handle,
    'SELECT d.at AS at, d.session AS ordinal, d.position AS position, d.revision AS revision, s.id AS session, t.document AS document FROM doc d JOIN session s ON s.ordinal = d.session JOIN text t ON t.id = d.id WHERE d.id = ?',
  )
  const inWindow = (at: bigint) =>
    (window.from === null || at >= BigInt(window.from)) &&
    (window.to === null || at <= BigInt(window.to))
  const rows = ids.flatMap(id => {
    const held = row.get(id)!
    const at = held['at'] as bigint
    if (!inWindow(at)) return []
    const match = judge(JSON.parse(String(held['document'])) as IndexDocument)
    if (match === null) return []
    const [session, position, revision] = [
      String(held['session']),
      String(held['position']),
      String(held['revision']),
    ]
    return [{ doc: docOf(at, id), session, position, revision, match }]
  })
  return { pieces: weighed, holding, rows }
}
