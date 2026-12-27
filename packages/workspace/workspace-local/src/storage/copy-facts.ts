import {
  landingDueMs,
  type CopyMore,
  type CopyRecord,
  type CopyTxn,
  type KeptOver,
  type LandingRecord,
  type LandingsDue,
  type OwedTelling,
  type SourceStanding,
  type WorkInHand,
} from '@omne-harness/workspace'
import type {
  CheckpointId,
  CopyState,
  CopyWhy,
  DirectoryKind,
  InstanceId,
  LineOfWork,
} from '@omne-harness/workspace-contract'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import { count, select, text, type SqlPort } from './sql-port.ts'
import { SORTING, SORTING_LINE } from './schema.ts'

type Row = QueryRows['rows'][number]

const orNull = (cell: unknown): string | null => (cell === null ? null : text(cell))

const COPY =
  'SELECT copy, workspace, tenant, line, source, start, base, name, branch, directory, state, why, last, changed_ms, is_cleared, laid_as, more FROM ws_copies'
const NOTHING_MORE = {
  prepared: null,
  clash: null,
  taking: null,
  said: null,
  wentBack: null,
  settling: [],
  marks: [],
}
const copyOf = (row: Row): CopyRecord => ({
  copy: text(row[0]) as InstanceId,
  workspace: text(row[1]),
  origin: {
    tenant: text(row[2]),
    line: text(row[3]) as LineOfWork,
    source: text(row[4]) as InstanceId,
    start: text(row[5]) as CheckpointId,
    base: text(row[6]) as CheckpointId,
    name: text(row[7]),
  },
  branch: orNull(row[8]),
  directory: text(row[9]),
  state: JSON.parse(text(row[10])) as CopyState,
  why: row[11] === null ? null : (JSON.parse(text(row[11])) as CopyWhy),
  last: orNull(row[12]) as CheckpointId | null,
  changedAtMs: count(row[13]),
  isCleared: count(row[14]) === 1,
  as: text(row[15]) as DirectoryKind,
  more:
    row[16] === null
      ? {
          startedAtMs: count(row[13]),
          ...NOTHING_MORE,
          lodging: { kind: count(row[14]) === 1 ? 'gone' : 'whole' },
        }
      : (JSON.parse(text(row[16])) as CopyMore),
})

/** The rest is looked at once some of these are gone. */
const CLOSED_LOOKED_AT = 2_000

const whyOf = (why: CopyWhy | null) => (why === null ? null : JSON.stringify(why))

/** The first cell as what was written there, or null without a row. */
function stored<T>(port: SqlPort, sql: string, params: readonly SqlValue[]): T | null {
  const [row] = select(port, sql, params)
  return row === undefined ? null : (JSON.parse(text(row[0])) as T)
}
const counted = (port: SqlPort, sql: string, params: readonly SqlValue[]): number =>
  count(port.execute(sql, params).rows[0]?.[0])

export function copyFacts(port: SqlPort): CopyTxn {
  const run = (sql: string, params: readonly SqlValue[]) => void port.execute(sql, params)
  return {
    copy: copy => {
      const [row] = select(port, `${COPY} WHERE copy = ?`, [copy])
      return row === undefined ? null : copyOf(row)
    },
    insertCopy: ({
      copy,
      workspace,
      origin,
      branch,
      directory,
      as,
      state,
      why,
      last,
      changedAtMs,
      isCleared,
      more,
    }) =>
      run(
        'INSERT INTO ws_copies (copy, workspace, tenant, line, source, start, base, name, branch, directory, state, is_open, why, last, changed_ms, is_cleared, laid_as, more) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          copy,
          workspace,
          origin.tenant,
          origin.line,
          origin.source,
          origin.start,
          origin.base,
          origin.name,
          branch,
          directory,
          JSON.stringify(state),
          state.kind === 'closed' ? 0 : 1,
          whyOf(why),
          last,
          changedAtMs,
          isCleared ? 1 : 0,
          as,
          JSON.stringify(more),
        ],
      ),
    updateCopy: ({ copy, origin, state, why, last, changedAtMs, isCleared, more }) =>
      run(
        'UPDATE ws_copies SET line = ?, base = ?, state = ?, is_open = ?, why = ?, last = ?, changed_ms = ?, is_cleared = ?, more = ? WHERE copy = ?',
        [
          origin.line,
          origin.base,
          JSON.stringify(state),
          state.kind === 'closed' ? 0 : 1,
          whyOf(why),
          last,
          changedAtMs,
          isCleared ? 1 : 0,
          JSON.stringify(more),
          copy,
        ],
      ),
    openCopiesOf: tenant =>
      counted(
        port,
        'SELECT count(*) FROM ws_copies c JOIN ws_relations r ON r.workspace = c.workspace AND r.tenant = c.tenant WHERE c.tenant = ? AND c.is_open = 1',
        [tenant],
      ),
    openCopiesIn: (workspace, askedBy) =>
      port
        .execute(
          'SELECT copy, CASE WHEN tenant = ? THEN name END FROM ws_copies WHERE workspace = ? AND is_open = 1 ORDER BY rowid',
          [askedBy, workspace],
        )
        .rows.map(row => ({
          copy: text(row[0]) as InstanceId,
          name: row[1] === null ? null : text(row[1]),
        })),
    standing: source =>
      stored(port, 'SELECT standing FROM ws_landing_sources WHERE source = ?', [source]),
    putStanding: (standing, dueMs) =>
      run(
        'INSERT INTO ws_landing_sources (source, standing, due_ms) VALUES (?, ?, ?) ON CONFLICT(source) DO UPDATE SET standing = excluded.standing, due_ms = excluded.due_ms',
        [standing.source, JSON.stringify(standing), dueMs],
      ),
    workInHand: source =>
      stored(port, 'SELECT work FROM ws_landing_works WHERE source = ?', [source]),
    putWork: work =>
      run(
        'INSERT INTO ws_landing_works (source, work) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET work = excluded.work',
        [work.source, JSON.stringify(work)],
      ),
    endWork: source => run('DELETE FROM ws_landing_works WHERE source = ?', [source]),
    landing: landing => storedLanding(port, landing),
    latestLanding: source =>
      counted(port, 'SELECT coalesce(max(position), 0) FROM ws_landings WHERE source = ?', [
        source,
      ]),
    insertLanding: record =>
      run(
        'INSERT INTO ws_landings (landing, source, position, undoes, kept_until_ms, record) VALUES (?, ?, ?, ?, ?, ?)',
        [
          record.landing,
          record.source,
          record.position,
          record.undoes,
          landingDueMs(record),
          JSON.stringify(record),
        ],
      ),
    updateLanding: record =>
      run('UPDATE ws_landings SET kept_until_ms = ?, record = ? WHERE landing = ?', [
        landingDueMs(record),
        JSON.stringify(record),
        record.landing,
      ]),
    forgetLanding: landing => run('DELETE FROM ws_landings WHERE landing = ?', [landing]),
    forgetCopy: copy => run('DELETE FROM ws_copies WHERE copy = ?', [copy]),
    telling: telling =>
      stored(port, 'SELECT record FROM ws_landing_tellings WHERE telling = ?', [telling]),
    insertTelling: telling =>
      run(
        'INSERT INTO ws_landing_tellings (telling, since_ms, record) VALUES (?, ?, ?) ON CONFLICT(telling) DO NOTHING',
        [telling.telling, telling.sinceMs, JSON.stringify(telling)],
      ),
    endTelling: telling => run('DELETE FROM ws_landing_tellings WHERE telling = ?', [telling]),
  }
}

const storedLanding = (port: SqlPort, landing: string): LandingRecord | null =>
  stored(port, 'SELECT record FROM ws_landings WHERE landing = ?', [landing])

export const copyReads = {
  copy: (port: SqlPort, copy: string) => copyFacts(port).copy(copy),
  'copies-in': (port: SqlPort, workspace: string) =>
    select(port, `${COPY} WHERE workspace = ? ORDER BY rowid`, [workspace]).map(copyOf),
  'copies-laid-out': (port: SqlPort, limit: string) =>
    port
      .execute(`${COPY} WHERE is_cleared = 0 ORDER BY rowid LIMIT ?`, [Number(limit)])
      .rows.map(copyOf),
  'copies-for': (port: SqlPort, tenant: string, line: string) =>
    select(port, `${COPY} WHERE tenant = ? AND line = ? ORDER BY rowid`, [tenant, line]).map(
      copyOf,
    ),
  'source-at': (
    port: SqlPort,
    source: string,
  ): Readonly<{ standing: SourceStanding | null; work: WorkInHand | null }> => ({
    standing: copyFacts(port).standing(source),
    work: copyFacts(port).workInHand(source),
  }),
  landings: (port: SqlPort, source: string, before: string, limit: string) =>
    port
      .execute(
        'SELECT record FROM ws_landings WHERE source = ? AND position < ? ORDER BY position DESC LIMIT ?',
        [source, Number(before), Number(limit)],
      )
      .rows.map(row => JSON.parse(text(row[0])) as LandingRecord),
  landing: storedLanding,
  'kept-over': (port: SqlPort, atMs: string, limit: string): KeptOver => {
    const now = Number(atMs)
    const landings = port.execute(
      'SELECT record FROM ws_landings WHERE kept_until_ms <= ? ORDER BY kept_until_ms LIMIT ?',
      [now, Number(limit)],
    ).rows
    const [later] = port.execute(
      'SELECT kept_until_ms FROM ws_landings WHERE kept_until_ms > ? ORDER BY kept_until_ms LIMIT 1',
      [now],
    ).rows
    const closed = port
      .execute(
        `${COPY} WHERE is_open = 0 AND is_cleared = 1 AND copy NOT IN (SELECT source FROM ws_copies) ORDER BY changed_ms LIMIT ?`,
        [CLOSED_LOOKED_AT],
      )
      .rows.map(copyOf)
    const untilMs = ({ state }: CopyRecord) =>
      state.kind === 'closed' ? state.keptUntilMs : Number.POSITIVE_INFINITY
    const next = [
      ...(later === undefined ? [] : [count(later[0])]),
      ...closed.map(untilMs).filter(ms => ms > now),
    ]
    return {
      landings: landings.map(row => JSON.parse(text(row[0])) as LandingRecord),
      copies: closed.filter(copy => untilMs(copy) <= now).slice(0, Number(limit)),
      nextMs: next.length === 0 ? null : Math.min(...next),
    }
  },
  'landings-due': (port: SqlPort, atMs: string, limit: string): LandingsDue => {
    const now = Number(atMs)
    const due = port.execute(
      'SELECT source FROM ws_landing_sources WHERE due_ms <= ? ORDER BY due_ms, source LIMIT ?',
      [now, Number(limit)],
    ).rows
    const [later] = port.execute(
      'SELECT due_ms FROM ws_landing_sources WHERE due_ms > ? ORDER BY due_ms LIMIT 1',
      [now],
    ).rows
    return {
      sources: due.map(row => text(row[0]) as InstanceId),
      nextMs: later === undefined ? null : count(later[0]),
    }
  },
  'landings-sorted': (port: SqlPort, tenant: string, line: string): LandingRecord[] =>
    select(
      port,
      `SELECT record FROM ws_landings WHERE ${SORTING_LINE} = ? AND ${SORTING} = 'asked'`,
      [line],
    )
      .map(row => JSON.parse(text(row[0])) as LandingRecord)
      .filter(record => record.tenant === tenant),
  'tellings-owed': (port: SqlPort, limit: string): OwedTelling[] =>
    port
      .execute('SELECT record FROM ws_landing_tellings ORDER BY since_ms, telling LIMIT ?', [
        Number(limit),
      ])
      .rows.map(row => JSON.parse(text(row[0])) as OwedTelling),
} as const
