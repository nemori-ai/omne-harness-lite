import type { Brief, Exchange, Job } from '@omne-harness/im-contract'
import type {
  AccountNote,
  GoingOn,
  Heeded,
  Opened,
  Owed,
  Owing,
  PageMark,
  Sending,
  ShownCard,
  Word,
} from '@omne-harness/im'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import { ROW_LIMIT } from './schema.ts'
import type { SqlPort } from './write.ts'

const parsed = <T>(value: SqlValue | undefined): T => JSON.parse(String(value)) as T
/** A result that reaches past the limit fails instead of being cut. */
function all(port: SqlPort, sql: string, params: readonly SqlValue[]): QueryRows['rows'] {
  const { rows } = port.execute(`${sql} LIMIT ${String(ROW_LIMIT + 1)}`, params)
  if (rows.length > ROW_LIMIT) throw new Error('more rows than one statement may return')
  return rows
}
function first<T>(port: SqlPort, sql: string, params: readonly SqlValue[]): T | null {
  const value = port.execute(`${sql} LIMIT 1`, params).rows[0]?.[0]
  return value == null ? null : parsed<T>(value)
}
const texts = (rows: QueryRows['rows']): readonly string[] => rows.map(([value]) => String(value))

const OF_KEY =
  'SELECT e.exchange FROM im_key k JOIN im_exchange e ON e.id = k.exchange WHERE k.key = ?'
export const exchangeOf = (port: SqlPort, id: string): Exchange | null =>
  first(port, 'SELECT exchange FROM im_exchange WHERE id = ?', [id])
export const byKey = (port: SqlPort, key: string): Exchange | null => first(port, OF_KEY, [key])

export function heeds(
  port: SqlPort,
  asked: Readonly<{ account: string; id: string; keys: readonly string[]; quotes: string | null }>,
): Heeded {
  const { account, id, keys, quotes } = asked
  const of = (message: string) =>
    port.execute('SELECT exchange FROM im_message WHERE account = ? AND id = ? LIMIT 1', [
      account,
      message,
    ]).rows[0]
  const isKnown = of(id) !== undefined
  const quoted = quotes === null ? undefined : of(quotes)?.[0]
  if (typeof quoted === 'string') return { isKnown, exchange: exchangeOf(port, quoted), quoted }
  for (const key of keys) {
    const exchange = byKey(port, key)
    if (exchange !== null) return { isKnown, exchange, quoted: null }
  }
  return { isKnown, exchange: null, quoted: null }
}

export const wordsOf = (port: SqlPort, exchange: string): readonly Word[] =>
  all(port, 'SELECT word FROM im_message WHERE exchange = ? AND word IS NOT NULL ORDER BY no', [
    exchange,
  ]).map(([word]) => parsed<Word>(word))
export const wordOf = (port: SqlPort, account: string, id: string): Word | null =>
  first(port, 'SELECT word FROM im_message WHERE account = ? AND id = ?', [account, id])
export const sendingOf = (port: SqlPort, id: string): Sending | null =>
  first(port, 'SELECT sending FROM im_sending WHERE id = ?', [id])

export function accountOf(port: SqlPort, id: string): AccountNote {
  const row = port.execute('SELECT cursor, marks, standing FROM im_account WHERE id = ? LIMIT 1', [
    id,
  ]).rows[0]
  const [cursor, marks, standing] = row ?? []
  return {
    cursor: cursor == null ? null : String(cursor),
    marks: marks == null ? null : Number(marks) === 1,
    standing: standing == null ? null : parsed(standing),
  }
}

export const answeredBy = (port: SqlPort, session: string): readonly Exchange[] =>
  all(port, 'SELECT exchange FROM im_exchange WHERE session = ? ORDER BY id', [session]).map(
    ([row]) => parsed<Exchange>(row),
  )
export const sessionsOf = (port: SqlPort, home: string): readonly string[] =>
  texts(
    all(
      port,
      "SELECT DISTINCT session FROM im_exchange WHERE home = ? AND state <> 'over' AND session IS NOT NULL ORDER BY session",
      [home],
    ),
  )

/** How many messages of the assistant are told of: a thread hangs on one of the latest. */
const LATEST = 5
const UNSETTLED =
  "SELECT 1 FROM im_sending WHERE due IS NOT NULL AND json_extract(sending, '$.exchange') = ? AND json_extract(sending, '$.state') IN ('sending', 'unknown') LIMIT 1"
export function goingOn(port: SqlPort, account: string, place: string | null): readonly GoingOn[] {
  const at = "SELECT exchange FROM im_exchange WHERE account = ? AND state <> 'over'"
  const rows =
    place === null
      ? all(port, `${at} ORDER BY id`, [account])
      : all(port, `${at} AND place = ? ORDER BY id`, [account, place])
  return rows.map(([row]) => {
    const exchange = parsed<Exchange>(row)
    const ours = `SELECT id FROM im_message WHERE exchange = ? AND ours = 1 ORDER BY at DESC LIMIT ${String(LATEST)}`
    return {
      exchange,
      sent: texts(port.execute(ours, [exchange.id]).rows),
      isUnsettled:
        exchange.topic === null &&
        exchange.place.kind === 'group' &&
        port.execute(UNSETTLED, [exchange.id]).rows.length > 0,
    }
  })
}

export function page(port: SqlPort, before: PageMark | null, limit: number): readonly Exchange[] {
  const size = Math.min(limit, ROW_LIMIT)
  const order = `ORDER BY last_at DESC, id LIMIT ${String(size)}`
  const { rows } =
    before === null
      ? port.execute(`SELECT exchange FROM im_exchange ${order}`, [])
      : port.execute(
          `SELECT exchange FROM im_exchange WHERE last_at < ? OR (last_at = ? AND id > ?) ${order}`,
          [before.lastAt, before.lastAt, before.id],
        )
  return rows.map(([row]) => parsed<Exchange>(row))
}

export const cardsOf = (
  port: SqlPort,
  account: string,
  ofThese: readonly string[],
): readonly ShownCard[] =>
  all(
    port,
    `SELECT shown FROM im_card WHERE account = ? AND (state <> 'ended' OR card IN (${ofThese.map(() => '?').join(', ')})) ORDER BY at, mark`,
    [account, ...ofThese],
  ).map(([shown]) => parsed<ShownCard>(shown))
export const cardOf = (
  port: SqlPort,
  account: string,
  by: Readonly<{ mark?: string; message?: string }>,
): ShownCard | null =>
  by.mark === undefined
    ? first(port, 'SELECT shown FROM im_card WHERE account = ? AND message = ?', [
        account,
        by.message ?? '',
      ])
    : first(port, 'SELECT shown FROM im_card WHERE account = ? AND mark = ?', [account, by.mark])

/** One written before anything could be opened in it opens nothing. */
const briefIn = (value: SqlValue | undefined): Brief => {
  const brief = parsed<Omit<Brief, 'looks'> & Partial<Brief>>(value)
  return { ...brief, looks: brief.looks ?? [] }
}
export const briefOf = (port: SqlPort, id: string): Brief | null => {
  const [row] = all(port, 'SELECT brief FROM im_brief WHERE id = ?', [id])
  return row === undefined ? null : briefIn(row[0])
}
export const briefsOf = (port: SqlPort): readonly Brief[] =>
  all(port, 'SELECT brief FROM im_brief ORDER BY id', []).map(([brief]) => briefIn(brief))
export const openedOf = (port: SqlPort, session: string): Opened | null =>
  first(port, 'SELECT opened FROM im_opened WHERE session = ?', [session])
export const jobOf = (port: SqlPort, id: string): Job | null =>
  first(port, 'SELECT job FROM im_job WHERE id = ?', [id])
export const jobsOf = (port: SqlPort): readonly Job[] =>
  all(port, "SELECT job FROM im_job WHERE state <> 'over' ORDER BY id", []).map(([job]) =>
    parsed<Job>(job),
  )
export const answering = (port: SqlPort): readonly string[] =>
  texts(all(port, "SELECT session FROM im_opened WHERE state <> 'gone' ORDER BY session", []))

export const answered = (port: SqlPort): readonly Exchange[] =>
  all(
    port,
    "SELECT exchange FROM im_exchange WHERE home = 'reply' AND state <> 'over' ORDER BY id",
    [],
  ).map(([row]) => parsed<Exchange>(row))

/** Only what is owed is read, by indexes that hold nothing else. */
export function owingAt(port: SqlPort, now: string): Owing {
  const due = (table: string) =>
    texts(
      all(port, `SELECT id FROM ${table} WHERE due IS NOT NULL AND due <= ? ORDER BY due`, [now]),
    )
  const next = (table: string) =>
    port.execute(
      `SELECT due FROM ${table} WHERE due IS NOT NULL AND due > ? ORDER BY due LIMIT 1`,
      [now],
    ).rows[0]?.[0]
  const coming = [next('im_exchange'), next('im_sending'), next('im_job')].flatMap(each =>
    each == null ? [] : [String(each)],
  )
  return {
    exchanges: due('im_exchange'),
    sendings: due('im_sending'),
    jobs: due('im_job'),
    notices: all(port, 'SELECT owed FROM im_owed ORDER BY rowid', []).map(([owed]) =>
      parsed<Owed>(owed),
    ),
    next: coming.toSorted()[0] ?? null,
  }
}
