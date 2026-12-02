import { z } from 'zod'
import {
  filterKey,
  instantSchema,
  recipientKey,
  recipientRefSchema,
  wakeCeilingSchema,
  type Beat,
  type BoxEntry,
  type Marks,
  type NotificationRecord,
  type RecipientRef,
  type SendIdentity,
  type StrategyFailure,
  type StrategyRecord,
  type SubscriptionKey,
  type WakeCeiling,
  type PullState,
} from '@omne-harness/notification-contract'
import type { NotificationTxn, SendRecord, UnitMembership } from '@omne-harness/notification'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import {
  beatSchema,
  CLOSED_SCOPES_TABLE,
  closedScopeSchema,
  destinationSchema,
  acceptedNotificationSchema,
  marksSchema,
  MEMBERS_TABLE,
  SUBSCRIPTIONS_TABLE,
  ROW_LIMIT,
  STRATEGIES_TABLE,
  CEILINGS_TABLE,
  FAILURES_TABLE,
  FOCUS_TABLE,
  PULLS_TABLE,
  pullStateSchema,
  strategyFailureRowSchema,
  strategyRecordSchema,
  sendRecordSchema,
  storedUnitSchema,
  subscriptionSchema,
} from './schema.ts'

/** What both the participant and the read handler are given: one statement at a time, inside one transaction. */
export type SqlPort = Readonly<{ execute(sql: string, params: readonly SqlValue[]): QueryRows }>

const PERSON: RecipientRef = { kind: 'person' }
const text = z.string()

/** Runs a SELECT with the row limit. A result that reaches past the limit fails instead of being cut. */
export function select(port: SqlPort, sql: string, params: readonly SqlValue[]): QueryRows['rows'] {
  const found = port.execute(`${sql} LIMIT ${ROW_LIMIT + 1}`, params).rows
  if (found.length > ROW_LIMIT) throw new Error('more rows than one statement may return')
  return found
}

/** Every stored row is parsed where it is read: a row that does not fit its schema fails the read. */
function rows<T>(
  port: SqlPort,
  schema: z.ZodType<T>,
  sql: string,
  params: readonly SqlValue[],
): T[] {
  return select(port, sql, params).map(row => schema.parse(JSON.parse(text.parse(row[0]))))
}

const one = <T>(found: readonly T[]): T | null => found[0] ?? null
const unresolved = (marks: Marks) =>
  marks.resolved === null && marks.supersededBy === null ? 1 : 0
const cell = <T>(schema: z.ZodType<T>, value: unknown): T =>
  schema.parse(JSON.parse(text.parse(value)))

/** A notification as stored: what was fixed when it was accepted, and its marks now. */
export function notificationOf(accepted: unknown, marks: unknown): NotificationRecord {
  return { ...cell(acceptedNotificationSchema, accepted), marks: cell(marksSchema, marks) }
}

function notifications(
  port: SqlPort,
  where: string,
  params: readonly SqlValue[],
): NotificationRecord[] {
  const sql = `SELECT record, marks FROM nt_notifications WHERE ${where}`
  return select(port, sql, params).map(row => notificationOf(row[0], row[1]))
}
const scopeKey = (key: SubscriptionKey) => JSON.stringify(key.scope)
const subscriptionParams = (key: SubscriptionKey) => [
  recipientKey(key.recipient),
  key.source,
  key.type,
  scopeKey(key),
  filterKey(key.filter),
]

export function boxEntry(record: NotificationRecord, send: SendRecord): BoxEntry {
  const { type, content } = send.event
  const { title, body, locator } = content
  return {
    ...record,
    source: record.identity.source,
    type,
    title,
    body,
    locator,
    external: send.external,
    origin: send.event.origin,
  }
}

const IN_STRONG_UNIT = `SELECT 1 FROM ${MEMBERS_TABLE} m WHERE m.recipient = n.recipient AND m.destination = ? AND m.source = n.source AND m.event_id = n.event_id AND m.kind = 'strong'`

function noteMembers(port: SqlPort, unit: UnitMembership, members: readonly SendIdentity[]) {
  const sql = `INSERT OR IGNORE INTO ${MEMBERS_TABLE} (recipient, destination, source, event_id, unit, kind, formed_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
  const recipient = recipientKey(unit.destination.recipient)
  const rows = members.length === 0 ? [{ source: '', eventId: '' }] : members
  for (const { source, eventId } of rows)
    port.execute(sql, [
      recipient,
      unit.destination.id,
      source,
      eventId,
      unit.id,
      unit.kind,
      unit.formedAt,
    ])
}

export function lastUnitAt(
  port: SqlPort,
  recipient: RecipientRef,
  identity: SendIdentity,
  on: string | null = null,
) {
  const where = on === null ? '' : ' AND destination = ?'
  const sql = `SELECT MAX(formed_at) FROM ${MEMBERS_TABLE} WHERE recipient = ? AND source = ? AND event_id = ?${where}`
  const params = [recipientKey(recipient), identity.source, identity.eventId]
  const [row] = select(port, sql, on === null ? params : [...params, on])
  return row?.[0] === null || row?.[0] === undefined ? null : instantSchema.parse(row[0])
}

export function recentUnits(port: SqlPort, recipient: RecipientRef, limit: number) {
  if (limit <= 0) return []
  const sql = `SELECT unit, MAX(formed_at) AS at FROM ${MEMBERS_TABLE} WHERE recipient = ? GROUP BY unit ORDER BY at DESC, unit DESC LIMIT ?`
  const found = port.execute(sql, [recipientKey(recipient), limit]).rows
  return found.map(row => instantSchema.parse(row[1])).reverse()
}

export const BOX =
  'SELECT n.record, n.marks, s.record FROM nt_notifications n JOIN nt_sends s ON s.source = n.source AND s.event_id = n.event_id'

function entries(port: SqlPort, where: string, params: readonly SqlValue[]): BoxEntry[] {
  return select(port, `${BOX} WHERE ${where} ORDER BY n.sequence ASC`, params).map(row =>
    boxEntry(notificationOf(row[0], row[1]), cell(sendRecordSchema, row[2])),
  )
}

export function sendOf(port: SqlPort, source: string, eventId: string): SendRecord | null {
  const sql = 'SELECT record FROM nt_sends WHERE source = ? AND event_id = ?'
  return one(rows(port, sendRecordSchema, sql, [source, eventId]))
}

export function beatOf(port: SqlPort, recipient: RecipientRef): Beat {
  const sql = 'SELECT beat FROM nt_beats WHERE recipient = ?'
  return one(rows(port, beatSchema, sql, [recipientKey(recipient)])) ?? { kind: 'default' }
}

export function strategyOf(port: SqlPort, recipient: RecipientRef): StrategyRecord | null {
  const sql = `SELECT record FROM ${STRATEGIES_TABLE} WHERE recipient = ?`
  return one(rows(port, strategyRecordSchema, sql, [recipientKey(recipient)]))
}

export function focusOf(port: SqlPort, recipient: RecipientRef): boolean {
  const sql = `SELECT 1 FROM ${FOCUS_TABLE} WHERE recipient = ?`
  return select(port, sql, [recipientKey(recipient)]).length > 0
}

export function ceilingOf(port: SqlPort, recipient: RecipientRef): WakeCeiling | null {
  const sql = `SELECT ceiling FROM ${CEILINGS_TABLE} WHERE recipient = ?`
  return one(rows(port, wakeCeilingSchema, sql, [recipientKey(recipient)]))
}

export function failureOf(port: SqlPort, recipient: RecipientRef): StrategyFailure | null {
  const sql = `SELECT record FROM ${FAILURES_TABLE} WHERE recipient = ?`
  return one(rows(port, strategyFailureRowSchema, sql, [recipientKey(recipient)]))?.failure ?? null
}

export function failuresOf(port: SqlPort) {
  return rows(
    port,
    strategyFailureRowSchema,
    `SELECT record FROM ${FAILURES_TABLE} ORDER BY rowid`,
    [],
  )
}

export function pullStatesOf(port: SqlPort): PullState[] {
  return rows(port, pullStateSchema, `SELECT record FROM ${PULLS_TABLE} ORDER BY source`, [])
}

type StrategyPart =
  | 'strategy'
  | 'putStrategy'
  | 'focus'
  | 'putFocus'
  | 'ceiling'
  | 'putCeiling'
  | 'strategyFailure'
  | 'putStrategyFailure'
  | 'putPullState'

function strategyTxn(port: SqlPort): Pick<NotificationTxn, StrategyPart> {
  return {
    putPullState(state) {
      port.execute(
        `INSERT INTO ${PULLS_TABLE} (source, record) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET record = excluded.record`,
        [state.source, JSON.stringify(state)],
      )
    },
    focus: recipient => focusOf(port, recipient),
    putFocus(recipient, on) {
      const sql = on
        ? `INSERT INTO ${FOCUS_TABLE} (recipient) VALUES (?) ON CONFLICT(recipient) DO NOTHING`
        : `DELETE FROM ${FOCUS_TABLE} WHERE recipient = ?`
      port.execute(sql, [recipientKey(recipient)])
    },
    ceiling: recipient => ceilingOf(port, recipient),
    putCeiling(recipient, ceiling) {
      if (ceiling === null) {
        port.execute(`DELETE FROM ${CEILINGS_TABLE} WHERE recipient = ?`, [recipientKey(recipient)])
        return
      }
      port.execute(
        `INSERT INTO ${CEILINGS_TABLE} (recipient, ceiling) VALUES (?, ?) ON CONFLICT(recipient) DO UPDATE SET ceiling = excluded.ceiling`,
        [recipientKey(recipient), JSON.stringify(ceiling)],
      )
    },
    strategyFailure: recipient => failureOf(port, recipient),
    putStrategyFailure(recipient, failure) {
      if (failure === null) {
        port.execute(`DELETE FROM ${FAILURES_TABLE} WHERE recipient = ?`, [recipientKey(recipient)])
        return
      }
      port.execute(
        `INSERT INTO ${FAILURES_TABLE} (recipient, record) VALUES (?, ?) ON CONFLICT(recipient) DO UPDATE SET record = excluded.record`,
        [recipientKey(recipient), JSON.stringify({ recipient, failure })],
      )
    },
    strategy: recipient => strategyOf(port, recipient),
    putStrategy(recipient, record) {
      port.execute(
        `INSERT INTO ${STRATEGIES_TABLE} (recipient, record) VALUES (?, ?) ON CONFLICT(recipient) DO UPDATE SET record = excluded.record`,
        [recipientKey(recipient), JSON.stringify(record)],
      )
    },
  }
}

function scopeTxn(
  port: SqlPort,
): Pick<NotificationTxn, 'replaceSend' | 'subscriptionsIn' | 'closedScope' | 'putClosedScope'> {
  return {
    replaceSend(record) {
      const { source, eventId } = record.identity
      const sql = 'UPDATE nt_sends SET record = ? WHERE source = ? AND event_id = ?'
      port.execute(sql, [JSON.stringify(record), source, eventId])
    },
    subscriptionsIn: (source, scope) =>
      rows(
        port,
        subscriptionSchema,
        `SELECT record FROM ${SUBSCRIPTIONS_TABLE} WHERE source = ? AND scope = ? ORDER BY rowid`,
        [source, JSON.stringify({ kind: 'subject', equals: scope })],
      ),
    closedScope: (source, scope) =>
      one(
        rows(
          port,
          closedScopeSchema,
          `SELECT record FROM ${CLOSED_SCOPES_TABLE} WHERE source = ? AND scope = ?`,
          [source, scope],
        ),
      ),
    putClosedScope(record) {
      port.execute(`INSERT INTO ${CLOSED_SCOPES_TABLE} (source, scope, record) VALUES (?, ?, ?)`, [
        record.source,
        record.scope,
        JSON.stringify(record),
      ])
    },
  }
}

/** The person is a recipient of every tenant, written or not, and always the first. */
export function recipientsOf(port: SqlPort): RecipientRef[] {
  const sql = "SELECT record FROM nt_recipients WHERE recipient <> 'person' ORDER BY rowid"
  return [PERSON, ...rows(port, recipientRefSchema, sql, [])]
}

export function currentSequence(port: SqlPort): number {
  const [row] = select(port, "SELECT value FROM nt_counters WHERE name = 'sequence'", [])
  return row === undefined ? 0 : Number(z.bigint().or(z.number()).parse(row[0]))
}

/** One tenant's facts over one SQL transaction. The scripts of the domain run on it unchanged. */
export function sqlTxn(port: SqlPort): NotificationTxn {
  const where = 'recipient = ? AND source = ? AND event_id = ?'
  const keyOf = (recipient: RecipientRef, identity: SendIdentity) => [
    recipientKey(recipient),
    identity.source,
    identity.eventId,
  ]
  return {
    send: (source, eventId) => sendOf(port, source, eventId),
    insertSend(record) {
      const { source, eventId } = record.identity
      const sql = 'INSERT INTO nt_sends (source, event_id, record) VALUES (?, ?, ?)'
      port.execute(sql, [source, eventId, JSON.stringify(record)])
    },
    ...scopeTxn(port),
    recipients: () => recipientsOf(port),
    ensureRecipient(recipient) {
      const sql =
        'INSERT INTO nt_recipients (recipient, record) VALUES (?, ?) ON CONFLICT(recipient) DO NOTHING'
      port.execute(sql, [recipientKey(recipient), JSON.stringify(recipient)])
    },
    subscriptionsFor: (source, type) =>
      rows(
        port,
        subscriptionSchema,
        `SELECT record FROM ${SUBSCRIPTIONS_TABLE} WHERE source = ? AND type = ? ORDER BY rowid`,
        [source, type],
      ),
    expireSubscription(key) {
      const current = this.subscription(key)
      if (current !== null) this.putSubscription({ ...current, expired: true })
    },
    subscription: key =>
      one(
        rows(
          port,
          subscriptionSchema,
          `SELECT record FROM ${SUBSCRIPTIONS_TABLE} WHERE recipient = ? AND source = ? AND type = ? AND scope = ? AND filter = ?`,
          subscriptionParams(key),
        ),
      ),
    subscriptionsOf: recipient =>
      rows(
        port,
        subscriptionSchema,
        `SELECT record FROM ${SUBSCRIPTIONS_TABLE} WHERE recipient = ? ORDER BY rowid`,
        [recipientKey(recipient)],
      ),
    putSubscription(subscription) {
      port.execute(
        `INSERT INTO ${SUBSCRIPTIONS_TABLE} (recipient, source, type, scope, filter, record) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(recipient, source, type, scope, filter) DO UPDATE SET record = excluded.record`,
        [...subscriptionParams(subscription), JSON.stringify(subscription)],
      )
    },
    deleteSubscription(key) {
      port.execute(
        `DELETE FROM ${SUBSCRIPTIONS_TABLE} WHERE recipient = ? AND source = ? AND type = ? AND scope = ? AND filter = ?`,
        subscriptionParams(key),
      )
    },
    setBeat(recipient, beat) {
      port.execute(
        'INSERT INTO nt_beats (recipient, beat) VALUES (?, ?) ON CONFLICT(recipient) DO UPDATE SET beat = excluded.beat',
        [recipientKey(recipient), JSON.stringify(beat)],
      )
    },
    ...strategyTxn(port),
    nextSequence() {
      const next = currentSequence(port) + 1
      port.execute(
        "INSERT INTO nt_counters (name, value) VALUES ('sequence', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
        [next],
      )
      return next
    },
    notification: (recipient, identity) =>
      one(notifications(port, where, keyOf(recipient, identity))),
    insertNotification({ marks, ...accepted }) {
      const { identity, recipient, sequence, level, quiet, replaceKey } = accepted
      port.execute(
        'INSERT INTO nt_notifications (recipient, source, event_id, sequence, strong, quiet, unresolved, replace_key, record, marks) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          ...keyOf(recipient, identity),
          sequence,
          level === 'strong' ? 1 : 0,
          quiet ? 1 : 0,
          unresolved(marks),
          replaceKey,
          JSON.stringify(accepted),
          JSON.stringify(marks),
        ],
      )
    },
    setMarks(recipient, identity, marks) {
      const sql = `UPDATE nt_notifications SET marks = ?, unresolved = ? WHERE ${where}`
      port.execute(sql, [JSON.stringify(marks), unresolved(marks), ...keyOf(recipient, identity)])
    },
    sameKey: (recipient, source, replaceKey) =>
      notifications(port, 'recipient = ? AND source = ? AND replace_key = ? ORDER BY sequence', [
        recipientKey(recipient),
        source,
        replaceKey,
      ]),
    currentSequence: () => currentSequence(port),
    pendingStrong: (destination, after) =>
      entries(
        port,
        `n.recipient = ? AND n.unresolved = 1 AND n.strong = 1 AND n.quiet = 0 AND n.sequence > ? AND NOT EXISTS (${IN_STRONG_UNIT})`,
        [recipientKey(destination.recipient), after, destination.id],
      ),
    unresolved: recipient =>
      entries(port, 'n.recipient = ? AND n.unresolved = 1', [recipientKey(recipient)]),
    destinations: recipient =>
      rows(
        port,
        destinationSchema,
        'SELECT record FROM nt_destinations WHERE recipient = ? ORDER BY rowid',
        [recipientKey(recipient)],
      ),
    putDestination(destination) {
      port.execute(
        'INSERT INTO nt_destinations (recipient, id, record) VALUES (?, ?, ?) ON CONFLICT(recipient, id) DO UPDATE SET record = excluded.record',
        [recipientKey(destination.recipient), destination.id, JSON.stringify(destination)],
      )
    },
    deleteDestination(ref) {
      const sql = 'DELETE FROM nt_destinations WHERE recipient = ? AND id = ?'
      port.execute(sql, [recipientKey(ref.recipient), ref.id])
    },
    unit: id => one(rows(port, storedUnitSchema, 'SELECT record FROM nt_units WHERE id = ?', [id])),
    putUnit(unit) {
      port.execute(
        'INSERT INTO nt_units (id, pending, due_at, record) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET pending = excluded.pending, due_at = excluded.due_at, record = excluded.record',
        [unit.id, unit.state === 'pending' ? 1 : 0, unit.dueAt, JSON.stringify(unit)],
      )
    },
    noteMembers: (unit, members) => noteMembers(port, unit, members),
    lastUnitAt: (destination, identity) =>
      lastUnitAt(port, destination.recipient, identity, destination.id),
    recentUnits: (recipient, limit) => recentUnits(port, recipient, limit),
    reminded(recipient, item) {
      const sql = 'SELECT item FROM nt_reminders WHERE recipient = ? AND item = ?'
      return select(port, sql, [recipientKey(recipient), item]).length > 0
    },
    insertReminder(recipient, item, at) {
      const sql = 'INSERT INTO nt_reminders (recipient, item, at) VALUES (?, ?, ?)'
      port.execute(sql, [recipientKey(recipient), item, at])
    },
  }
}
