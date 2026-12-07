import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { createScheduleDefinitionRef, type ScheduleRecord } from '@omne-harness/schedule'
import {
  ScheduleDefinitionSchema,
  ScheduleIdSchema,
  ScheduleViewSchema,
  type ScheduleControl,
} from '@omne-harness/schedule-contract'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import drbMigration from '../../src/storage/drb-migration.ts'
import migration from '../../src/storage/migration.ts'
import { canonical } from '../../src/storage/encoding.ts'
import { intendingIds, readRecord, saveRecord } from '../../src/storage/records.ts'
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
  return value
}
const id = (n: number) =>
  ScheduleIdSchema.parse(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
const work = (drbRef?: string) => ({
  kind: 'agent',
  instruction: { purpose: '整理回信' },
  session: {
    mode: 'new',
    agentDefinitionRef: 'coding',
    modes: { permission: 'never', environmentAdoptionRef: 'e', collaboration: 'auto-drive' },
    workspace: null,
    ...(drbRef === undefined ? {} : { drbRef }),
  },
  materials: [],
  returnTo: null,
  resultPolicy: {
    audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
    publication: { kind: 'provider', providerRef: 'session' },
    resultSeriesId: null,
    attention: 'silent',
    archive: { kind: 'none' },
  },
})
const working = (drbRef?: string) =>
  ScheduleDefinitionSchema.parse({
    ...definition,
    purpose: {
      kind: 'execution',
      scope: { kind: 'fleet' },
      catchUp: { kind: 'none' },
      overlap: 'skip',
      misfire: { kind: 'lapse' },
      work: work(drbRef),
    },
  })
function record(
  n: number,
  value = working('drb_1'),
  control: ScheduleControl = 'active',
  owner = context.owner,
): ScheduleRecord {
  const view = ScheduleViewSchema.parse({
    scheduleId: id(n),
    owner,
    author: { kind: 'human', actorRef: 'alice' },
    createdBy: 'alice',
    createdAt: now,
    definition: value,
    revision: 1,
    definitionRevision: 1,
    stateRevision: 1,
    timeRuleRevision: 1,
    control,
    standing: access().currentStanding,
    nextOccurrence: null,
    predecessorId: null,
    successorId: null,
    promotedBy: null,
    promotedAt: null,
    discardedBy: null,
    discardedAt: null,
    sourceScheduleKey: null,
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

describe('the schedules that intend to use a DRB, in storage', () => {
  it('a schedule saved before there was a DRB reads as it was after the migration, and selects none', () => {
    const p = port()
    const old = record(10, working())
    // The row as the release before this column wrote it.
    p.execute(
      'INSERT INTO sc_schedules (owner, schedule_id, author, agent_ref, control, standing, created_by, device_ref, calendar_id, purpose, record) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        canonical(context.owner),
        id(10),
        'a',
        null,
        'active',
        'ready',
        'alice',
        null,
        null,
        'execution',
        canonical(old),
      ],
    )
    drbMigration.up(p)
    expect(drbMigration.verify(p)).toEqual({ kind: 'verified' })
    expect(readRecord(p, context.owner, id(10))).toEqual(old)
    expect(intendingIds(p, context.owner, 'drb_1')).toEqual([])
    expect(createScheduleDefinitionRef(old.view)).toEqual(old.definitionRef)
  })

  it('answers the schedules of this owner, not ended, whose new session selects this DRB', () => {
    const p = port()
    drbMigration.up(p)
    const other = { kind: 'tenant', tenantId: 't2', ownerId: 'bob' } as const
    const saved = [
      record(11),
      record(12, working('drb_1'), 'paused'),
      record(13, working('drb_1'), 'draft'),
      record(14, working('drb_1'), 'stopped'),
      record(15, working('drb_1'), 'superseded'),
      record(16, working('drb_2')),
      record(17, working()),
      record(18, working('drb_1'), 'active', other),
    ]
    for (const each of saved) saveRecord(p, each)
    expect(intendingIds(p, context.owner, 'drb_1')).toEqual([id(11), id(12), id(13)])
    expect(intendingIds(p, other, 'drb_1')).toEqual([id(18)])
    saveRecord(p, record(11, working('drb_1'), 'stopped'))
    expect(intendingIds(p, context.owner, 'drb_1')).toEqual([id(12), id(13)])
  })

  it('answers at most two hundred in one read, and more is no answer rather than a part', () => {
    const p = port()
    drbMigration.up(p)
    for (let n = 1; n <= 200; n += 1) saveRecord(p, record(1000 + n))
    expect(intendingIds(p, context.owner, 'drb_1')).toHaveLength(200)
    saveRecord(p, record(2000))
    expect(() => intendingIds(p, context.owner, 'drb_1')).toThrow(
      'More schedules select the DRB than one read answers',
    )
  })
})
