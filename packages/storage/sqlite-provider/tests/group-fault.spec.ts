import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inputDigestV2, type CommitRequestV2 } from '@omne-harness/sql-contract'
import { GroupRunner, type CommitJob } from '../src/worker/group.ts'
import { ModuleCache } from '../src/worker/modules.ts'
import type { CommitReply, WorkerEnv } from '../src/worker/protocol.ts'
import {
  createProvider,
  defaultConfig,
  makeWorkspace,
  type Built,
  type Workspace,
} from './support.ts'
import {
  buildGroupMaterials,
  domainFile,
  groupRegistration,
  op,
  readRows,
  seqCommand,
} from './group-support.ts'
import { DOMAIN } from './support.ts'

let workspace: Workspace
let built: Built
let real: DatabaseSync | null = null

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildGroupMaterials(workspace)
  const provider = await createProvider(workspace, built)
  const registered = await provider.storage.registerCombination(groupRegistration(built))
  if (registered.kind !== 'registered') throw new Error(registered.kind)
  await provider.control.close({ initiator: 'disposal' })
})

afterEach(async () => {
  try {
    real?.exec('rollback')
  } catch {}
  real?.close()
  real = null
  await workspace.remove()
})

type Log = string[]

function wrap(
  db: DatabaseSync,
  log: Log,
  fail: (sql: string, count: number) => boolean,
  failStatement: (params: readonly unknown[]) => boolean = () => false,
): DatabaseSync {
  const counts = new Map<string, number>()
  return new Proxy(db, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target)
      if (property === 'prepare')
        return (sql: string) => {
          const statement = target.prepare(sql)
          return new Proxy(statement, {
            get(inner, name) {
              const member: unknown = Reflect.get(inner, name, inner)
              if (name === 'run')
                return (...params: unknown[]) => {
                  if (failStatement(params)) {
                    log.push(`fail-run:${sql}`)
                    throw Object.assign(new Error('injected io'), { errcode: 10 })
                  }
                  return inner.run(...(params as []))
                }
              return typeof member === 'function'
                ? (member as (...args: unknown[]) => unknown).bind(inner)
                : member
            },
          })
        }
      if (property === 'exec')
        return (sql: string) => {
          const count = (counts.get(sql) ?? 0) + 1
          counts.set(sql, count)
          if (fail(sql, count)) {
            log.push(`fail:${sql}`)
            throw Object.assign(new Error('injected'), { errcode: 10 })
          }
          log.push(`exec:${sql}`)
          return target.exec(sql)
        }
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value
    },
  })
}

function runner(
  log: Log,
  fail: (sql: string, count: number) => boolean,
  failStatement?: (params: readonly unknown[]) => boolean,
  writeSetLingerMs = 0,
  closing: () => boolean = () => false,
): GroupRunner {
  real = new DatabaseSync(domainFile(workspace))
  real.exec('PRAGMA foreign_keys = ON')
  const config = defaultConfig(workspace.storageRoot)
  const env: WorkerEnv = {
    file: domainFile(workspace),
    // A write set stays open only for a domain that belongs to one owner.
    domain: writeSetLingerMs > 0 ? 'session/tenant-a/one' : DOMAIN,
    catalog: built.catalog,
    lockWaitMs: config.lockWaitMs,
    walAutocheckpointPages: config.walAutocheckpointPages,
    journalSizeLimitBytes: config.journalSizeLimitBytes,
    maxResponseBytes: config.maxResponseBytes,
    maxOperationResponseBytes: config.maxOperationResponseBytes,
    maxDiagnosticBytes: config.maxDiagnosticBytes,
    groupMaxOperations: config.groupMaxOperations,
    groupCollectMs: 0,
    groupMaxInputBytes: config.groupMaxInputBytes,
    groupMaxResponseReservationBytes: config.groupMaxResponseReservationBytes,
    groupMaxExecutionSliceMs: 1000,
    writeSetLingerMs,
    generation: 1,
    statementReadings: false,
    exclusive: false,
    checkpointIntervalMs: 1000,
    checkpointWalBytes: 16777216,
    walReadPauseBytes: 67108864,
    walWriteStopBytes: 134217728,
    closingFlag: new SharedArrayBuffer(4),
  }
  const { generation } = real.prepare('select generation from _sql_generation').get() as {
    generation: number
  }
  const state = {
    db: wrap(real, log, fail, failStatement),
    modules: new ModuleCache(),
    writeGeneration: generation,
    scope: writeSetLingerMs > 0 ? ({ kind: 'tenant', tenant: 'tenant-a' } as const) : null,
  }
  return new GroupRunner(env, state, closing)
}

const job = (id: number, request: CommitRequestV2): CommitJob => ({
  id,
  arrivedAt: 0,
  request: { kind: 'commit', request, inputDigest: inputDigestV2(request) },
})

const insert = (key: string): CommitRequestV2 => op(built, key, [seqCommand({ tag: key })])
const failing = (key: string): CommitRequestV2 =>
  op(built, key, [seqCommand({ mode: 'fail', tag: key })])

type Outcome = Readonly<{ replies: Map<number, CommitReply>; fatal: boolean; unstarted: number[] }>

async function run(
  group: GroupRunner,
  log: Log,
  requests: readonly CommitRequestV2[],
): Promise<Outcome> {
  const replies = new Map<number, CommitReply>()
  const result = await group.run(
    requests.map((request, index) => job(index + 1, request)),
    (id, reply) => {
      log.push(`post:${String(id)}:${reply.kind}`)
      replies.set(id, reply)
    },
  )
  return { replies, fatal: result.fatal, unstarted: result.unstarted.map(item => item.id) }
}

const kinds = (outcome: Outcome): string[] =>
  [...outcome.replies.entries()].sort(([a], [b]) => a - b).map(([, reply]) => reply.kind)

const receipts = (): unknown[] =>
  readRows(workspace, 'select operation_key, kind from _sql_receipt order by rowid')

describe('C03: a result is posted only after the physical commit that holds it', () => {
  it('posts the group results after the outer COMMIT', async () => {
    const log: Log = []
    const group = runner(log, () => false)
    const outcome = await run(group, log, [insert('a'), insert('b')])
    expect(kinds(outcome)).toEqual(['receipt', 'receipt'])
    const commit = log.indexOf('exec:COMMIT')
    expect(commit).toBeGreaterThan(-1)
    expect(log.findIndex(entry => entry.startsWith('post:'))).toBeGreaterThan(commit)
    expect(log.filter(entry => entry === 'exec:COMMIT')).toHaveLength(1)
    expect(log).toContain('exec:SAVEPOINT op_1')
    expect(log).toContain('exec:SAVEPOINT op_2')
  })

  it('posts the failed operation only after the second short transaction commits', async () => {
    const log: Log = []
    const group = runner(log, () => false)
    const outcome = await run(group, log, [insert('a'), failing('b'), insert('c')])
    expect(kinds(outcome).slice(0, 2)).toEqual(['receipt', 'receipt'])
    expect(outcome.unstarted).toEqual([3])
    const commits = log.flatMap((entry, index) => (entry === 'exec:COMMIT' ? [index] : []))
    expect(commits).toHaveLength(2)
    expect(log.indexOf('post:1:receipt')).toBeGreaterThan(commits[0] as number)
    expect(log.indexOf('post:2:receipt')).toBeGreaterThan(commits[1] as number)
    expect(log.indexOf('post:1:receipt')).toBeLessThan(commits[1] as number)
    expect(log).toContain('exec:ROLLBACK TO op_2')
  })
})

describe('C04: faults in the two physical phases (SPEC 7.7.2)', () => {
  it('prefix COMMIT fails: the prefix and the failed operation are unknown, and the failed one is not saved', async () => {
    const log: Log = []
    const group = runner(log, (sql, count) => sql === 'COMMIT' && count === 1)
    const outcome = await run(group, log, [insert('a'), failing('b')])
    expect(kinds(outcome)).toEqual(['unknown', 'unknown'])
    expect(receipts()).toEqual([])
    expect(log.filter(entry => entry === 'exec:BEGIN IMMEDIATE')).toHaveLength(1)
  })

  it('second short transaction fails: the prefix stays committed, the failed operation is unknown', async () => {
    const log: Log = []
    const group = runner(log, (sql, count) => sql === 'BEGIN IMMEDIATE' && count === 2)
    const outcome = await run(group, log, [insert('a'), failing('b')])
    expect(kinds(outcome)).toEqual(['receipt', 'unknown'])
    expect(receipts()).toEqual([{ operation_key: 'a', kind: 'committed' }])
  })

  it('second short transaction COMMIT fails: the failed operation is unknown and nothing of it is durable', async () => {
    const log: Log = []
    const group = runner(log, (sql, count) => sql === 'COMMIT' && count === 2)
    const outcome = await run(group, log, [insert('a'), failing('b')])
    expect(kinds(outcome)).toEqual(['receipt', 'unknown'])
    expect(receipts()).toEqual([{ operation_key: 'a', kind: 'committed' }])
  })

  it('a COMMIT that fails with no failed operation leaves the whole group unknown', async () => {
    const log: Log = []
    const group = runner(log, (sql, count) => sql === 'COMMIT' && count === 1)
    const outcome = await run(group, log, [insert('a'), insert('b')])
    expect(kinds(outcome)).toEqual(['unknown', 'unknown'])
    expect(outcome.fatal).toBe(false)
    expect(receipts()).toEqual([])
  })
})

describe('C09: ROLLBACK TO that cannot be confirmed (SPEC 7.7.2, state unclear)', () => {
  it('ROLLBACK TO and ROLLBACK both fail: prefix and failed operation are unknown, the group stops, the Worker must end', async () => {
    const log: Log = []
    const group = runner(log, sql => sql.startsWith('ROLLBACK'))
    const outcome = await run(group, log, [insert('a'), failing('b'), insert('c')])
    expect(kinds(outcome)).toEqual(['unknown', 'unknown'])
    expect(outcome.fatal).toBe(true)
    expect(log.some(entry => entry === 'exec:COMMIT')).toBe(false)
  })

  it('ROLLBACK TO fails but the transaction can be rolled back: nothing is durable and nothing is claimed', async () => {
    const log: Log = []
    const group = runner(log, sql => sql.startsWith('ROLLBACK TO'))
    const outcome = await run(group, log, [insert('a'), failing('b')])
    expect(kinds(outcome)).toEqual(['unknown', 'unknown'])
    expect(outcome.fatal).toBe(true)
    expect(receipts()).toEqual([])
  })

  it('ROLLBACK TO fails with no prefix: the failed operation is unknown, no rolled_back receipt, the Worker must end', async () => {
    const log: Log = []
    const group = runner(log, sql => sql.startsWith('ROLLBACK TO'))
    const outcome = await run(group, log, [failing('b')])
    expect([...outcome.replies.values()]).toEqual([
      { kind: 'unknown', diagnostic: 'rollback_state_unclear' },
    ])
    expect(outcome.fatal).toBe(true)
    expect(receipts()).toEqual([])
    expect(log.filter(entry => entry === 'exec:BEGIN IMMEDIATE')).toHaveLength(1)
  })

  it('ROLLBACK TO fails after a staged prefix: prefix and failed operation are unknown, the suffix does not run', async () => {
    const log: Log = []
    const group = runner(log, sql => sql.startsWith('ROLLBACK TO'))
    const outcome = await run(group, log, [insert('a'), failing('b'), insert('c')])
    expect(kinds(outcome)).toEqual(['unknown', 'unknown'])
    expect(outcome.replies.get(1)).toEqual({
      kind: 'unknown',
      diagnostic: 'rollback_state_unclear',
    })
    expect(outcome.fatal).toBe(true)
    expect(outcome.unstarted).toEqual([3])
    expect(receipts()).toEqual([])
    expect(log).not.toContain('exec:SAVEPOINT op_3')
    expect(log.filter(entry => entry === 'exec:BEGIN IMMEDIATE')).toHaveLength(1)
  })
})

describe('C04: an environment error inside a participant statement (SPEC 7.6)', () => {
  const envStatement = (params: readonly unknown[]): boolean => params[0] === 'ENV'

  it('alone in the group: the operation is unknown and no receipt is written', async () => {
    const log: Log = []
    const group = runner(log, () => false, envStatement)
    const outcome = await run(group, log, [insert('ENV')])
    expect(kinds(outcome)).toEqual(['unknown'])
    expect(log).toContain('fail-run:insert into t_seq(tag) values (?)')
    expect(receipts()).toEqual([])
  })

  it('after a prefix: the prefix is committed, the failed operation is unknown, no rollback receipt', async () => {
    const log: Log = []
    const group = runner(log, () => false, envStatement)
    const outcome = await run(group, log, [insert('a'), insert('ENV'), insert('c')])
    expect(kinds(outcome).slice(0, 2)).toEqual(['receipt', 'unknown'])
    expect(outcome.replies.get(1)).toMatchObject({ receipt: { kind: 'committed' } })
    expect(receipts()).toEqual([{ operation_key: 'a', kind: 'committed' }])
  })
})

describe('the write set of a tenant domain', () => {
  const kept = (log: Log, fail: (sql: string, count: number) => boolean = () => false) =>
    runner(log, fail, undefined, 60_000)

  it('answers each operation as it ends and commits nothing until the set is settled', async () => {
    const log: Log = []
    const group = kept(log)
    const first = await run(group, log, [insert('a'), insert('b')])
    const second = await run(group, log, [insert('c')])
    expect([...kinds(first), ...kinds(second)]).toEqual(['receipt', 'receipt', 'receipt'])
    expect(log.filter(entry => entry === 'exec:BEGIN IMMEDIATE')).toHaveLength(1)
    expect(log).not.toContain('exec:COMMIT')
    expect(receipts()).toEqual([])
    expect(first.replies.get(1)).toMatchObject({ staged: true, wrote: ['t_seq'] })
    expect(group.settle()).toEqual({
      kind: 'settled',
      set: { operations: 3, participants: ['seq'] },
    })
    expect(log.filter(entry => entry === 'exec:COMMIT')).toHaveLength(1)
    expect(receipts()).toHaveLength(3)
    expect(group.settle()).toEqual({ kind: 'empty' })
  })

  it('takes a failed operation back to its savepoint and keeps what the set held', async () => {
    const log: Log = []
    const group = kept(log)
    const outcome = await run(group, log, [insert('a'), failing('b'), insert('c')])
    expect(kinds(outcome)).toEqual(['receipt', 'receipt'])
    expect(outcome.unstarted).toEqual([3])
    expect(log).toContain('exec:ROLLBACK TO ws_op')
    expect(log).not.toContain('exec:COMMIT')
    expect(group.settle()).toMatchObject({ kind: 'settled', set: { operations: 1 } })
    expect(receipts()).toEqual([
      { operation_key: 'a', kind: 'committed' },
      { operation_key: 'b', kind: 'rolled_back' },
    ])
  })

  it('leaves no transaction open when the only operation of the set was refused without a receipt', async () => {
    const log: Log = []
    const group = kept(log)
    const refused: CommitRequestV2 = {
      ...failing('b'),
      identity: { ...failing('b').identity, recall: 'never' },
    }
    const outcome = await run(group, log, [refused])
    expect(kinds(outcome)).toEqual(['receipt'])
    expect(group.openSince).toBeNull()
    expect(real?.isTransaction).toBe(false)
  })

  it('loses the whole set when its commit fails: what it answered is gone', async () => {
    const log: Log = []
    const group = kept(log, sql => sql === 'COMMIT')
    const outcome = await run(group, log, [insert('a'), insert('b')])
    expect(kinds(outcome)).toEqual(['receipt', 'receipt'])
    expect(group.settle()).toMatchObject({ kind: 'lost' })
    expect(real?.isTransaction).toBe(false)
    expect(receipts()).toEqual([])
    expect(readRows(workspace, 'select count(*) as n from t_seq')).toEqual([{ n: 0 }])
  })

  it('reports the set as lost when a later operation breaks the transaction', async () => {
    const log: Log = []
    const group = kept(log, (sql, count) => sql === 'SAVEPOINT ws_op' && count === 2)
    await run(group, log, [insert('a')])
    const replies = new Map<number, CommitReply>()
    const result = await group.run([job(2, insert('b'))], (id, reply) => replies.set(id, reply))
    expect(replies.get(2)?.kind).toBe('unknown')
    expect(result.lost).toBe('write_set_aborted')
    expect(group.openSince).toBeNull()
    expect(receipts()).toEqual([])
  })
})

const ending = (key: string): CommitRequestV2 =>
  op(built, key, [seqCommand({ mode: 'end-tx', tag: key })])
const unknown = (diagnostic: string): CommitReply => ({ kind: 'unknown', diagnostic })
const answers = (outcome: Outcome): CommitReply[] =>
  [...outcome.replies.entries()].sort(([a], [b]) => a - b).map(([, reply]) => reply)

describe('the outer transaction of a group, step by step', () => {
  it('BEGIN fails: every operation is unknown and says where, and the Worker goes on', async () => {
    const log: Log = []
    const outcome = await run(
      runner(log, sql => sql === 'BEGIN IMMEDIATE'),
      log,
      [insert('a'), insert('b')],
    )
    expect(answers(outcome)).toEqual([unknown('begin:sqlite_10'), unknown('begin:sqlite_10')])
    expect(outcome.fatal).toBe(false)
    expect(outcome.unstarted).toEqual([])
    expect(receipts()).toEqual([])
  })

  it('another writer moved the write generation: nothing runs, all is unknown, the Worker must end', async () => {
    const log: Log = []
    const group = runner(log, () => false)
    real?.exec('update _sql_generation set generation = generation + 1')
    const outcome = await run(group, log, [insert('a'), insert('b')])
    expect(answers(outcome)).toEqual([
      unknown('write_generation_changed'),
      unknown('write_generation_changed'),
    ])
    expect(outcome.fatal).toBe(true)
    expect(log).toContain('exec:ROLLBACK')
    expect(log).not.toContain('exec:SAVEPOINT op_1')
    expect(real?.isTransaction).toBe(false)
    expect(receipts()).toEqual([])
  })

  it('the write generation cannot be read: nothing runs, all is unknown, the Worker must end', async () => {
    const log: Log = []
    const group = runner(log, () => false)
    real?.exec('alter table _sql_generation rename to _sql_generation_gone')
    const outcome = await run(group, log, [insert('a')])
    expect(answers(outcome)).toEqual([unknown('write_generation_unreadable')])
    expect(outcome.fatal).toBe(true)
    expect(real?.isTransaction).toBe(false)
  })

  it('a COMMIT that fails says so to the prefix and to the failed operation alike', async () => {
    const log: Log = []
    const group = runner(log, (sql, count) => sql === 'COMMIT' && count === 1)
    const outcome = await run(group, log, [insert('a'), failing('b')])
    expect(answers(outcome)).toEqual([unknown('commit:sqlite_10'), unknown('commit:sqlite_10')])
    expect(outcome.fatal).toBe(false)
  })

  it('the rollback receipt cannot be written: the failed operation is unknown and says so', async () => {
    const log: Log = []
    const group = runner(log, (sql, count) => sql === 'BEGIN IMMEDIATE' && count === 2)
    const outcome = await run(group, log, [failing('b')])
    expect(answers(outcome)).toEqual([unknown('rollback_receipt:sqlite_10')])
    expect(outcome.fatal).toBe(false)
    expect(receipts()).toEqual([])
  })

  it('the outer ROLLBACK of a failed operation fails: its state is unclear and the Worker must end', async () => {
    const log: Log = []
    const outcome = await run(
      runner(log, sql => sql === 'ROLLBACK'),
      log,
      [failing('b')],
    )
    expect(answers(outcome)).toEqual([unknown('rollback_state_unclear')])
    expect(outcome.fatal).toBe(true)
    expect(receipts()).toEqual([])
  })

  it('a statement that ends the transaction, alone: it is rolled back and its receipt is saved', async () => {
    const log: Log = []
    const group = runner(log, () => false)
    await run(group, log, [insert('d')])
    const outcome = await run(group, log, [ending('e')])
    expect(outcome.replies.get(1)).toMatchObject({
      kind: 'receipt',
      recalled: false,
      receipt: { kind: 'rolled_back' },
    })
    expect(outcome.fatal).toBe(false)
    expect(receipts()).toEqual([
      { operation_key: 'd', kind: 'committed' },
      { operation_key: 'e', kind: 'rolled_back' },
    ])
  })

  it('a statement that ends the transaction after a staged prefix: both are unknown, nothing is durable', async () => {
    const log: Log = []
    const group = runner(log, () => false)
    await run(group, log, [insert('d')])
    const outcome = await run(group, log, [insert('a'), ending('e')])
    expect(answers(outcome)).toEqual([unknown('transaction_ended'), unknown('transaction_ended')])
    expect(outcome.fatal).toBe(false)
    expect(receipts()).toEqual([{ operation_key: 'd', kind: 'committed' }])
  })

  it('an environment error says so, and the Worker goes on', async () => {
    const log: Log = []
    const group = runner(
      log,
      () => false,
      params => params[0] === 'ENV',
    )
    const outcome = await run(group, log, [insert('ENV')])
    expect(answers(outcome)).toEqual([unknown('environment:sqlite_10')])
    expect(outcome.fatal).toBe(false)
  })

  it('a failed operation that keeps no receipt is answered as rolled back, and nothing is written for it', async () => {
    const log: Log = []
    const asked = failing('b')
    const never = { ...asked, identity: { ...asked.identity, recall: 'never' as const } }
    const outcome = await run(
      runner(log, () => false),
      log,
      [never],
    )
    expect(outcome.replies.get(1)).toMatchObject({
      kind: 'receipt',
      receipt: { kind: 'rolled_back' },
    })
    expect(receipts()).toEqual([])
    expect(log.filter(entry => entry === 'exec:BEGIN IMMEDIATE')).toHaveLength(1)
  })

  it('answers the same operation asked twice in one group once, and a different input under its key as a conflict', async () => {
    const log: Log = []
    const other = op(built, 'a', [seqCommand({ tag: 'another input' })])
    const outcome = await run(
      runner(log, () => false),
      log,
      [insert('a'), insert('a'), other],
    )
    expect(outcome.replies.get(1)).toMatchObject({ kind: 'receipt', recalled: false })
    expect(outcome.replies.get(2)).toMatchObject({ kind: 'receipt', recalled: true })
    expect(outcome.replies.get(3)).toMatchObject({
      kind: 'conflict',
      existing: { kind: 'committed' },
    })
    expect(receipts()).toEqual([{ operation_key: 'a', kind: 'committed' }])
  })

  it('starts no second operation once the Worker is closing: the rest is handed back unstarted', async () => {
    const log: Log = []
    const group = runner(
      log,
      () => false,
      undefined,
      0,
      () => true,
    )
    const outcome = await run(group, log, [insert('a'), insert('b'), insert('c')])
    expect(kinds(outcome)).toEqual(['receipt'])
    expect(outcome.unstarted).toEqual([2, 3])
    expect(receipts()).toEqual([{ operation_key: 'a', kind: 'committed' }])
  })
})
