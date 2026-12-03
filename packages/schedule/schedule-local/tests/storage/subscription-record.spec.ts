import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createScheduleDefinitionRef, type ScheduleRecord } from '@omne-harness/schedule'
import { ScheduleIdSchema, ScheduleViewSchema } from '@omne-harness/schedule-contract'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import drbMigration from '../../src/storage/drb-migration.ts'
import migration from '../../src/storage/migration.ts'
import { readRecord, saveRecord } from '../../src/storage/records.ts'
import { access, context, definition, now, observation } from './data.ts'

function port(): ParticipantPort {
  const db = new DatabaseSync(':memory:')
  const execute = (sql: string, params: readonly unknown[]) => {
    const statement = db.prepare(sql)
    statement.setReturnArrays(true)
    const values = params as SQLInputValue[]
    if (!statement.columns().length) {
      const { changes } = statement.run(...values)
      return { columns: [], rows: [], changes: BigInt(changes), lastInsertRowid: null }
    }
    const rows = statement.all(...values) as unknown as (readonly never[])[]
    return { columns: [], rows, changes: 0n, lastInsertRowid: null }
  }
  const value = { execute, requireFact: () => null, provideFact: () => undefined }
  migration.up(value)
  drbMigration.up(value)
  return value
}
const scheduleId = ScheduleIdSchema.parse('00000000-0000-4000-8000-0000000000aa')
function record(subscription: object | null): ScheduleRecord {
  const next = observation(definition).next
  const view = ScheduleViewSchema.parse({
    scheduleId,
    owner: context.owner,
    author: { kind: 'human', actorRef: 'alice' },
    createdBy: 'alice',
    createdAt: now,
    definition,
    revision: 1,
    definitionRevision: 1,
    stateRevision: 1,
    timeRuleRevision: 1,
    control: 'active',
    standing: access().currentStanding,
    nextOccurrence: next === null ? null : { ...next, dueAt: '2026-11-05T09:00:01.234Z' },
    predecessorId: null,
    successorId: null,
    promotedBy: null,
    promotedAt: null,
    discardedBy: null,
    discardedAt: null,
    sourceScheduleKey: null,
    subscription,
    eligibleConsumed: 0,
    acceptedJobCount: 0,
    observedAt: now,
  })
  return {
    view,
    activationExclusive: now,
    quota: { kind: 'held', reservationRef: 'reservation:1' },
    adoptedBasis: observation(definition).basis,
    definitionRef: createScheduleDefinitionRef(view),
  }
}

describe('a schedule made by a subscription in storage', () => {
  it('keeps its subscription and the due time of its next candidate', () => {
    const p = port()
    const written = record({
      feature: 'tea.daily',
      featureVersion: 2,
      parameters: { body: 'Green tea', loud: false },
      staggerOffsetMs: 1234,
      policyVersion: 'p1',
    })
    saveRecord(p, written)
    expect(readRecord(p, context.owner, scheduleId)).toEqual(written)
  })
  it('reads a record stored before subscriptions and archive confirmations as one with neither and no due time', () => {
    const p = port()
    const written = record(null)
    saveRecord(p, written)
    p.execute(
      "UPDATE sc_schedules SET record = json_remove(record, '$.view.subscription', '$.view.archiveConfirmation', '$.view.nextOccurrence.dueAt')",
      [],
    )
    const [stored] = p.execute('SELECT record FROM sc_schedules', []).rows
    const read = readRecord(p, context.owner, scheduleId)
    const kept = /subscription|archiveConfirmation/u.test(String(stored?.[0]))
    expect([written.view.archiveConfirmation, read?.view.archiveConfirmation]).toEqual([null, null])
    expect({ stored: kept, read }).toEqual({
      stored: false,
      read: {
        ...written,
        view: { ...written.view, nextOccurrence: { ...written.view.nextOccurrence, dueAt: null } },
      },
    })
  })
})
