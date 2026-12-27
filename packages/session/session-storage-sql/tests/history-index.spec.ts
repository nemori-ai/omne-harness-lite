import { sessionCommitCommands, throughSessionLog } from '../src/participants.ts'
import { heardOf } from '../src/committed.ts'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  CommitReceipt,
  ExecutionHistoryBoundary,
  SessionFailure,
  SessionLogConsequence,
  SessionLogReceipt,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { evidence, operationId, sessionId } from '@omne-harness/session-contract/testing'
import { encodeValue } from '../src/codec.ts'
import { executionRecordFacts, executionRecordSweepFacts } from '../src/participants.ts'
import { observedPrefix, readHistory, type HistoryFocus } from '../src/worker/history-index.ts'
import { app, textOf, TENANT_A, type App } from './fixtures/app.ts'
import {
  activeRun,
  agentEventOf,
  agentPublisher,
  cancelRun,
  eventOf,
  identityOf,
  openRealApp,
  registrationOf,
  startRun,
  workOf,
  type AgentPublisher,
  type RealApp,
} from './fixtures/real-provider.ts'

const ok = <T>(value: unknown): T => {
  expect(value, JSON.stringify(value)).toHaveProperty('ok')
  return (value as { ok: T }).ok
}
const failureOf = (value: unknown): SessionFailure => {
  expect(value, JSON.stringify(value)).toHaveProperty('failure')
  return (value as { failure: SessionFailure }).failure
}

const SESSION = 'session-1'
const commitLog = (a: App, observation: Parameters<NonNullable<App['port']['commitLog']>>[0]) => {
  if (a.port.commitLog === undefined) throw new Error('the SQL port offers no commitLog')
  return a.port.commitLog(observation)
}

type Scene = Readonly<{ a: App; agent: AgentPublisher }>

async function created(): Promise<Scene> {
  const a = await app({ intakeLimits: { maxPendingInputs: 100_000, maxInputBytes: 1_048_576 } })
  const agent = agentPublisher({
    storage: a.provider.storage,
    combination: { combinationVersion: 'c1', manifestDigest: 'a'.repeat(64) },
    domainOf: () => 'dom_0',
  })
  ok(await a.create(TENANT_A))
  return { a, agent }
}

async function open(s: Scene, n: number, accept = true) {
  if (accept) ok(await s.a.accept(TENANT_A, SESSION, `input-${String(n)}`))
  ok(await startRun(s.a, `start-run-${String(n)}`))
  return activeRun(await workOf(s.a))
}

async function interpreted(s: Scene, run: ReturnType<typeof activeRun>, n: number) {
  const event = eventOf(
    run,
    n,
    [registrationOf(run.attempt, `${run.execution}-${String(n)}`)],
    `log-${run.execution}-${String(n)}`,
  )
  await s.agent.publish(agentEventOf(event))
  return ok<SessionLogReceipt>(await commitLog(s.a, { observation: event }))
}

function indexOf(
  a: App,
  work: WorkSnapshot,
  execution: string,
  event: HistoryFocus['event'] = null,
) {
  const port = {
    execute: (sql: string, params: readonly unknown[]) =>
      a.provider.select('dom_0', sql, params as never),
  }
  const history = readHistory(
    port,
    textOf(TENANT_A),
    SESSION,
    work,
    { kind: 'pending', inputs: work.pending },
    {
      focus: {
        executions: [execution],
        event,
      },
    },
  )
  if (history === 'too-many') throw new Error('too many rows')
  return history
}

describe('the Agent rows of a decision in its own transaction', () => {
  it('the index holds the boundary, the facts, the batch and the admissions of the rows as written', async () => {
    const s = await created()
    const run = await open(s, 1)
    ok(await s.a.accept(TENANT_A, SESSION, 'input-2'))
    const second = (await workOf(s.a)).pending[0]
    if (second === undefined) throw new Error('input-2 is not pending')
    const batch = { id: 'batch-1', watermark: evidence('agent/watermark/1'), ordered: [second] }
    await s.agent.publish({
      ...agentEventOf(eventOf(run, 1, [{ kind: 'input-taken', batch: batch as never }], 'unused')),
      batch,
    })
    await s.agent.admit({
      tenant: TENANT_A,
      session: SESSION,
      execution: run.execution,
      input: second,
      operation: 'aop-submit-2',
      accepted: evidence('agent/accepted/2'),
      grant: evidence('agent/grant/2'),
      attachment: 'attachment-1',
    })
    const work = await workOf(s.a)
    const { index, reads } = indexOf(s.a, work, run.execution)
    const boundary = index.executions.find(item => item.execution === run.execution)
    expect(boundary).toMatchObject({
      run: run.run,
      revision: '1',
      executionEvidence: evidence(`${run.execution}/head/1`),
      emittedThrough: '1',
      readThrough: '0',
      interpreted: null,
      ended: null,
      facts: [
        { sequence: '1', source: evidence(`${run.execution}/event/1`), kinds: ['input-taken'] },
      ],
    } satisfies Partial<ExecutionHistoryBoundary>)
    expect(index.batches).toEqual([
      {
        run: run.run,
        execution: run.execution,
        sequence: '1',
        source: evidence(`${run.execution}/event/1`),
        batch,
      },
    ])
    const directory = index.inputs.find(item => item.input === second)
    expect(directory).toMatchObject({
      count: '1',
      members: [
        {
          ordinal: '0',
          execution: run.execution,
          run: run.run,
          attempt: run.attempt,
          operation: 'aop-submit-2',
        },
      ],
    })
    expect(reads.admissions).toEqual([
      expect.objectContaining({
        input: second,
        offset: '0',
        next: null,
        records: [
          expect.objectContaining({
            grant: evidence('agent/grant/2'),
            attachment: 'attachment-1',
            accepted: evidence('agent/accepted/2'),
          }),
        ],
      }),
    ])
  })

  async function twoAttempts(s: Scene) {
    const run = await open(s, 1)
    const claimed = ok(
      await s.a.port.commit({
        access: s.a.access(TENANT_A),
        command: {
          kind: 'claim',
          input: {
            tenant: TENANT_A,
            session: sessionId(SESSION),
            operation: operationId('claim-1'),
            run: run.run,
            instance: { owner: 'agent', id: 'instance-2' },
            continuity: evidence('continuity'),
            expected: run.revision,
          },
        },
        guards: [],
      }),
    )
    expect(claimed).toBeDefined()
    const later = activeRun(await workOf(s.a))
    expect(later.run).toBe(run.run)
    expect(later.attempt).not.toBe(run.attempt)
    return { run, first: run.attempt, second: later.attempt }
  }

  const submitted = (s: Scene, run: { execution: string }, input: string, attempt?: string) =>
    s.agent.admit({
      tenant: TENANT_A,
      session: SESSION,
      execution: run.execution,
      input: input as never,
      operation: `aop-submit-${input}`,
      accepted: evidence(`agent/accepted/${input}`),
      grant: evidence(`agent/receipt/${input}`),
      attachment: 'attachment-1',
      ...(attempt === undefined ? {} : { attempt }),
    })

  it('a Run with two SE15 proves the original attempt of each admission from the row', async () => {
    const s = await created()
    const { run, first, second } = await twoAttempts(s)
    ok(await s.a.accept(TENANT_A, SESSION, 'input-2'))
    ok(await s.a.accept(TENANT_A, SESSION, 'input-3'))
    await submitted(s, run, 'input-2', first)
    await submitted(s, run, 'input-3', second)
    const { index, reads } = indexOf(s.a, await workOf(s.a), run.execution)
    const attemptOf = (input: string) =>
      index.inputs.find(item => item.input === input)?.members.map(item => item.attempt)
    expect(attemptOf('input-2')).toEqual([first])
    expect(attemptOf('input-3')).toEqual([second])
    const records = reads.admissions.flatMap(page => page.records)
    expect(records.map(item => item.attempt).sort()).toEqual([first, second].sort())
    expect(records.find(item => item.attempt === first)?.attemptStarted).not.toEqual(
      records.find(item => item.attempt === second)?.attemptStarted,
    )
  })

  it('a row without the attempt on a Run with two SE15 is not proved, and is not guessed', async () => {
    const s = await created()
    const { run, first, second } = await twoAttempts(s)
    ok(await s.a.accept(TENANT_A, SESSION, 'input-2'))
    ok(await s.a.accept(TENANT_A, SESSION, 'input-3'))
    ok(await s.a.accept(TENANT_A, SESSION, 'input-4'))
    await submitted(s, run, 'input-2')
    await submitted(s, run, 'input-3', second)
    await submitted(s, run, 'input-4', 'attempt-of-another-run')
    const { index } = indexOf(s.a, await workOf(s.a), run.execution)
    expect(index.inputs.map(item => item.input)).not.toContain('input-2')
    expect(index.inputs.map(item => item.input)).not.toContain('input-4')
    expect(index.inputs.find(item => item.input === 'input-3')?.members[0]?.attempt).toBe(second)
    expect(first).not.toBe(second)
  })

  it('a row without the attempt on a Run with two SE15 is proved by the grant of its attempt', async () => {
    const s = await created()
    ok(await s.a.accept(TENANT_A, SESSION, 'input-1'))
    const started = ok<{ receipt: CommitReceipt }>(await startRun(s.a, 'start-run-1'))
    const run = activeRun(await workOf(s.a))
    const claimed = ok<{ receipt: CommitReceipt }>(
      await s.a.port.commit({
        access: s.a.access(TENANT_A),
        command: {
          kind: 'claim',
          input: {
            tenant: TENANT_A,
            session: sessionId(SESSION),
            operation: operationId('claim-1'),
            run: run.run,
            instance: { owner: 'agent', id: 'instance-2' },
            continuity: evidence('continuity'),
            expected: run.revision,
          },
        },
        guards: [],
      }),
    )
    const later = activeRun(await workOf(s.a))
    expect(later.attempt).not.toBe(run.attempt)
    ok(await s.a.accept(TENANT_A, SESSION, 'input-2'))
    ok(await s.a.accept(TENANT_A, SESSION, 'input-3'))
    const granted = (input: string, grant: CommitReceipt['source']) =>
      s.agent.admit({
        tenant: TENANT_A,
        session: SESSION,
        execution: run.execution,
        input: input as never,
        operation: `aop-submit-${input}`,
        accepted: evidence(`agent/accepted/${input}`),
        grant,
        attachment: 'attachment-1',
      })
    await granted('input-2', started.receipt.source)
    await granted('input-3', claimed.receipt.source)
    const { index, reads } = indexOf(s.a, await workOf(s.a), run.execution)
    const attemptOf = (input: string) =>
      index.inputs.find(item => item.input === input)?.members.map(item => item.attempt)
    expect(attemptOf('input-2')).toEqual([run.attempt])
    expect(attemptOf('input-3')).toEqual([later.attempt])
    const third = reads.admissions.find(page => page.input === ('input-3' as never))?.records[0]
    expect(third).toMatchObject({ attempt: later.attempt, grant: claimed.receipt.source })
    expect(third?.attemptStarted).not.toEqual(claimed.receipt.source)
  })

  it('one Run with one SE15 still proves a row that names no attempt', async () => {
    const s = await created()
    const run = await open(s, 1)
    ok(await s.a.accept(TENANT_A, SESSION, 'input-2'))
    await submitted(s, run, 'input-2')
    const { index } = indexOf(s.a, await workOf(s.a), run.execution)
    expect(index.inputs.find(item => item.input === 'input-2')?.members[0]?.attempt).toBe(
      run.attempt,
    )
  })

  it('one storage commit publishes the Agent event and interprets it: the judgment reads the rows of the same transaction', async () => {
    const s = await created()
    const run = await open(s, 1)
    const event = eventOf(run, 1, [registrationOf(run.attempt, 1)], 'log-joint')
    const result = await throughSessionLog(
      {
        storage: s.a.provider.storage,
        domain: { scope: { kind: 'tenant', tenant: textOf(TENANT_A) }, transactionDomain: 'dom_0' },
        tenant: textOf(TENANT_A),
        session: SESSION,
      },
      () =>
        s.a.provider.storage.commit({
          identity: identityOf(TENANT_A, 'dom_0', 'aop_joint_log'),
          combinationVersion: 'c1',
          manifestDigest: 'a'.repeat(64),
          commands: sessionCommitCommands([
            executionRecordFacts({
              tenant: TENANT_A,
              session: sessionId(SESSION),
              execution: run.execution,
              settledBy: null,
              expected: null,
              revision: '1',
              published: '0',
              operation: 'aop_joint_log',
              digest: 'sha256:joint-log',
              blobs: [],
              items: [],
              boundaries: [
                {
                  execution: run.execution,
                  revision: '1',
                  receipt: event.executionEvidence,
                  emittedThrough: '1',
                  acknowledged: '0',
                  ended: null,
                },
              ],
              facts: [
                {
                  kind: 'event',
                  event: { sequence: '1', source: event.source, kinds: ['call-registration'] },
                  body: { joint: true },
                },
              ],
              admissions: [],
            }),
            { participant: 'session', facts: { intent: 'log', observation: encodeValue(event) } },
          ]),
        }),
      heardOf,
    )
    expect(result.kind).toBe('committed')
    const work = await workOf(s.a)
    expect(work.run.kind === 'active' ? work.run.execution.readThrough : null).toBe('1')
    const unpublished = eventOf(
      run,
      2,
      [registrationOf(run.attempt, 'unpublished')],
      'log-unpublished',
    )
    expect(failureOf(await commitLog(s.a, { observation: unpublished }))).toMatchObject({
      kind: 'invalid',
    })
  })

  it('reads again the focused fact of the execution already read, and not one the focus names in another execution', async () => {
    const s = await created()
    const run = await open(s, 1)
    await interpreted(s, run, 1)
    const work = await workOf(s.a)
    const facts = (event: HistoryFocus['event']) =>
      indexOf(s.a, work, run.execution, event)
        .index.executions.find(item => item.execution === run.execution)
        ?.facts.map(fact => fact.sequence)
    expect(facts({ execution: run.execution, sequence: '1' })).toEqual(['1'])
    expect(facts({ execution: `${run.execution}-other`, sequence: '1' })).toEqual([])
    expect(facts(null)).toEqual([])
  })

  it('a placeholder head receipt is no receipt: the execution is not indexed and the commit is unavailable', async () => {
    const s = await created()
    const run = await open(s, 1)
    const placeholder = {
      owner: 'session-log-journal',
      record: `${run.execution}/head`,
      revision: '1',
      digest: 'unknown',
    }
    const event = {
      ...eventOf(run, 1, [registrationOf(run.attempt, 1)], 'log-placeholder'),
      executionEvidence: placeholder,
    }
    await s.agent.publish(agentEventOf(event))
    expect(indexOf(s.a, await workOf(s.a), run.execution).index.executions).toEqual([])
    expect(failureOf(await commitLog(s.a, { observation: event }))).toMatchObject({
      kind: 'unavailable',
    })
  })
})

describe('the observed-only tail of an earlier execution', () => {
  async function handedTail(tail: (s: Scene, run: ReturnType<typeof activeRun>) => Promise<void>) {
    const s = await created()
    const run = await open(s, 1)
    await interpreted(s, run, 1)
    ok(await s.a.accept(TENANT_A, SESSION, 'input-2'))
    const second = (await workOf(s.a)).pending.at(-1)
    if (second === undefined) throw new Error('input-2 is not pending')
    await s.agent.admit({
      tenant: TENANT_A,
      session: SESSION,
      execution: run.execution,
      input: second,
      operation: 'aop-submit-2',
      accepted: evidence('agent/accepted/2'),
      grant: evidence('agent/grant/2'),
      attachment: 'attachment-1',
    })
    ok(
      await s.a.port.commit({
        access: s.a.access(TENANT_A),
        command: {
          kind: 'receive',
          input: {
            tenant: TENANT_A,
            session: sessionId(SESSION),
            operation: operationId('handover-2'),
            fact: {
              kind: 'input-handover',
              execution: run.execution,
              input: second,
              result: { kind: 'accepted', receipt: evidence('agent/accepted/2') },
            },
          },
        } as never,
        guards: [],
      }),
    )
    await tail(s, run)
    ok(await cancelRun(s.a, run.run, 'cancel-1'))
    return { s, run, second }
  }

  const observed =
    (kinds: readonly string[]) => async (s: Scene, run: ReturnType<typeof activeRun>) => {
      for (const n of [2, 3])
        await s.agent.publish(
          agentEventOf(eventOf(run, n, [], 'unused'), n === 2 ? kinds : ['observed']),
        )
    }

  it('a complete observed tail lets the next startRun select the handed input', async () => {
    const { s } = await handedTail(observed(['observed']))
    ok(await startRun(s.a, 'start-run-2'))
  })

  it.each([
    [
      'a missing row',
      async (s: Scene, run: ReturnType<typeof activeRun>) => {
        await s.agent.publish(agentEventOf(eventOf(run, 3, [], 'unused'), ['observed']))
      },
    ],
    ['an empty kinds list', observed([])],
    ['an unknown kind', observed(['bogus'])],
    ['a mixed tail', observed(['observed', 'call-registration'])],
  ] as const)('%s answers unavailable, and nothing is written', async (_name, tail) => {
    const { s } = await handedTail(tail)
    const before = (await workOf(s.a)).revision
    expect(failureOf(await startRun(s.a, 'start-run-2'))).toMatchObject({ kind: 'unavailable' })
    expect((await workOf(s.a)).revision).toBe(before)
  })

  it('a tail that is not observed-only passes once its consequence is committed by commitLog', async () => {
    const { s, run } = await handedTail(async (s, run) => {
      const event = eventOf(
        run,
        2,
        [{ kind: 'observed' }, registrationOf(run.attempt, 'late')],
        'log-late',
      )
      await s.agent.publish(agentEventOf(event))
      await s.agent.publish(agentEventOf(eventOf(run, 3, [], 'unused'), ['observed']))
    })
    expect(failureOf(await startRun(s.a, 'start-run-2'))).toMatchObject({ kind: 'unavailable' })
    const event = {
      ...eventOf(run, 2, [{ kind: 'observed' }, registrationOf(run.attempt, 'late')], 'log-late'),
      revision: '3',
      executionEvidence: evidence(`${run.execution}/head/3`),
    }
    ok(await commitLog(s.a, { observation: event }))
    ok(await startRun(s.a, 'start-run-2-again'))
  })
})

describe('a pending input that a settled and swept execution admitted', () => {
  // The Run that admitted input-2 ends without taking it; its execution settles, and the next
  // writer generation sweeps the tombstone. The admission index outlives both.
  async function settledHand(sweep: boolean) {
    const s = await created()
    const run = await open(s, 1)
    await interpreted(s, run, 1)
    ok(await s.a.accept(TENANT_A, SESSION, 'input-2'))
    const second = (await workOf(s.a)).pending.at(-1)
    if (second === undefined) throw new Error('input-2 is not pending')
    await s.agent.admit({
      tenant: TENANT_A,
      session: SESSION,
      execution: run.execution,
      input: second,
      operation: 'aop-submit-2',
      accepted: evidence('agent/accepted/2'),
      grant: evidence('agent/grant/2'),
      attachment: 'attachment-1',
    })
    ok(await cancelRun(s.a, run.run, 'cancel-1'))
    await s.agent.settle(TENANT_A, SESSION, run.execution, 'gen_old')
    if (sweep) {
      const swept = await s.a.provider.storage.commit({
        identity: identityOf(TENANT_A, 'dom_0', 'sweep-gen-new'),
        combinationVersion: 'c1',
        manifestDigest: 'a'.repeat(64),
        commands: [executionRecordSweepFacts(TENANT_A, 'gen_new')],
      })
      expect(swept.kind).toBe('committed')
    }
    return { s, run, second }
  }

  it('starts the next Run while the tombstone of the settled execution is still there', async () => {
    const { s } = await settledHand(false)
    ok(await startRun(s.a, 'start-run-2'))
  })

  it('starts the next Run after the next writer generation swept the tombstone', async () => {
    const { s, run } = await settledHand(true)
    ok(await startRun(s.a, 'start-run-2'))
    expect(activeRun(await workOf(s.a)).run).not.toBe(run.run)
  })
})

describe('a call the Agent records bind before Session interprets them', () => {
  it('a producer fact about it waits while it is uninterpreted, and passes once interpreted', async () => {
    const s = await created()
    const run = await open(s, 1)
    const registration = registrationOf(run.attempt, 'late')
    if (
      registration.kind !== 'call-registration' ||
      registration.registration.kind !== 'associated'
    )
      throw new Error('an associated registration')
    const producer = registration.registration.binding.producer
    const event = eventOf(run, 1, [registration], 'log-late')
    await s.agent.publish({ ...agentEventOf(event), consequences: [registration] as never })
    expect(indexOf(s.a, await workOf(s.a), run.execution).reads.uninterpreted).toEqual([
      { execution: run.execution, sequence: '1', consumption: registration.consumption, producer },
    ])
    const fact = (name: string) =>
      s.a.port.commit({
        access: s.a.access(TENANT_A),
        command: {
          kind: 'receive',
          input: {
            tenant: TENANT_A,
            session: sessionId(SESSION),
            operation: operationId(name),
            fact: { kind: 'execution', producer, source: evidence(`fact/${name}`) },
          },
        } as never,
        guards: [],
      })
    expect(failureOf(await fact('early'))).toMatchObject({
      kind: 'unavailable',
      owner: 'session-history',
    })
    ok(await commitLog(s.a, { observation: event }))
    expect(indexOf(s.a, await workOf(s.a), run.execution).reads.uninterpreted).toEqual([])
    ok(await fact('after'))
  })

  it('a producer fact about a call no record binds is still refused as invalid', async () => {
    const s = await created()
    await open(s, 1)
    const refused = await s.a.port.commit({
      access: s.a.access(TENANT_A),
      command: {
        kind: 'receive',
        input: {
          tenant: TENANT_A,
          session: sessionId(SESSION),
          operation: operationId('never'),
          fact: {
            kind: 'execution',
            producer: { kind: 'model', call: 'never-bound' },
            source: evidence('fact/never'),
          },
        },
      } as never,
      guards: [],
    })
    expect(failureOf(refused)).toMatchObject({ kind: 'invalid', field: 'fact.producer' })
  })
})

describe('the prefix rule (a pure function)', () => {
  const boundary = (
    readThrough: string,
    facts: readonly (readonly [string, readonly string[], boolean])[],
  ) => ({
    run: 'run-1' as never,
    execution: 'execution-1',
    readThrough,
    facts: facts.map(([sequence, kinds, readable]) => ({
      sequence,
      source: readable ? evidence(`event/${sequence}`) : ({ owner: '' } as never),
      kinds: kinds as SessionLogConsequence['kind'][],
    })),
  })
  const KINDS: readonly (readonly string[])[] = [
    ['observed'],
    [],
    ['call-registration'],
    ['observed', 'ended'],
    ['observed', 'observed'],
  ]

  it('gives the longest continuous, readable, observed-only run after the progress, or none', () => {
    let cases = 0
    for (const readThrough of ['0', '1'])
      for (const sequences of [[], [1], [2], [1, 2], [2, 3], [1, 3], [2, 4], [1, 2, 3], [2, 3, 4]])
        for (const kinds of product(KINDS, sequences.length))
          for (const readable of product([true, false], sequences.length)) {
            const facts = sequences.map(
              (sequence, at) => [String(sequence), kinds[at]!, readable[at]!] as const,
            )
            const prefix = observedPrefix(boundary(readThrough, facts))
            let through = Number(readThrough)
            for (;;) {
              const next = facts.find(([sequence]) => Number(sequence) === through + 1)
              if (
                next === undefined ||
                next[1].length === 0 ||
                next[1].some(kind => kind !== 'observed') ||
                !next[2]
              )
                break
              through += 1
            }
            cases += 1
            if (through === Number(readThrough)) expect(prefix).toBeNull()
            else
              expect(prefix).toEqual({
                execution: 'execution-1',
                run: 'run-1',
                after: readThrough,
                through: String(through),
                facts: facts
                  .filter(
                    ([sequence]) =>
                      Number(sequence) > Number(readThrough) && Number(sequence) <= through,
                  )
                  .map(([sequence, kinds]) => ({
                    sequence,
                    source: evidence(`event/${sequence}`),
                    consequences: kinds.map(() => ({ kind: 'observed' })),
                  })),
              })
          }
    expect(cases).toBeGreaterThan(1000)
  })
})

function product<T>(values: readonly T[], length: number): T[][] {
  if (length === 0) return [[]]
  return product(values, length - 1).flatMap(rest => values.map(value => [...rest, value]))
}

async function counted(a: App, call: () => Promise<unknown>) {
  const from = a.provider.participantReads.length
  ok(await call())
  const reads = a.provider.participantReads.slice(from)
  const sum = (pattern: RegExp) =>
    reads.filter(item => pattern.test(item.sql)).reduce((total, item) => total + item.rows, 0)
  return {
    execution: sum(/FROM er_execution/u),
    facts: sum(/FROM er_fact\b/u),
    agent: sum(/FROM er_(execution|fact|admission_idx|admission_attempt_idx)\b/u),
    log: sum(/FROM sl_entry/u),
  }
}

describe('the rows a decision reads per Run', () => {
  async function rounds(count: number) {
    const s = await created()
    const per: {
      start: Awaited<ReturnType<typeof counted>>
      log: Awaited<ReturnType<typeof counted>>
    }[] = []
    for (let n = 1; n <= count; n += 1) {
      ok(await s.a.accept(TENANT_A, SESSION, `input-${String(n)}`))
      const start = await counted(s.a, () => startRun(s.a, `start-run-${String(n)}`))
      const run = activeRun(await workOf(s.a))
      const event = eventOf(
        run,
        1,
        [registrationOf(run.attempt, run.execution)],
        `log-${String(n)}`,
      )
      await s.agent.publish(agentEventOf(event))
      const log = await counted(s.a, () => commitLog(s.a, { observation: event }))
      ok(await cancelRun(s.a, run.run, `cancel-${String(n)}`))
      per.push({ start, log })
    }
    return per
  }

  it(
    '20 and 200 Runs read the same Agent rows in the same round, and the same in every round',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const short = await rounds(20)
      const long = await rounds(200)
      for (let at = 0; at < short.length; at += 1) {
        expect(long[at]?.start.agent).toBe(short[at]?.start.agent)
        expect(long[at]?.log.agent).toBe(short[at]?.log.agent)
      }
      expect(new Set(long.map(item => item.log.agent))).toEqual(new Set([long[0]?.log.agent]))
      expect(new Set(long.map(item => item.start.agent))).toEqual(new Set([long[0]?.start.agent]))
      expect(long.every(item => item.log.execution === 1)).toBe(true)
      const report = [0, 19, 199].map(at => ({
        round: at + 1,
        start: long[at]?.start,
        log: long[at]?.log,
      }))
      console.log(`K-5 read counts: ${JSON.stringify(report)}`)
    },
  )

  it('three fixed rounds: the startRun after an observed tail reads one fact row per unread event', async () => {
    const facts: number[] = []
    for (const unread of [1, 2, 3]) {
      const s = await created()
      const run = await open(s, 1)
      await interpreted(s, run, 1)
      ok(await s.a.accept(TENANT_A, SESSION, 'input-2'))
      const second = (await workOf(s.a)).pending.at(-1)
      if (second === undefined) throw new Error('input-2 is not pending')
      await s.agent.admit({
        tenant: TENANT_A,
        session: SESSION,
        execution: run.execution,
        input: second,
        operation: 'aop-submit-2',
        accepted: evidence('agent/accepted/2'),
        grant: evidence('agent/grant/2'),
        attachment: 'attachment-1',
      })
      for (let n = 2; n <= unread + 1; n += 1)
        await s.agent.publish(agentEventOf(eventOf(run, n, [], 'unused'), ['observed']))
      ok(await cancelRun(s.a, run.run, 'cancel-1'))
      facts.push((await counted(s.a, () => startRun(s.a, 'start-run-2'))).facts)
    }
    expect(facts).toEqual([1, 2, 3])
  })
})

describe('readWork carries the history index of its snapshot', () => {
  const reals: RealApp[] = []
  afterEach(async () => {
    for (const real of reals.splice(0)) await real.dispose()
  })

  it(
    'on the real provider the attempt of a call names its original execution',
    { tags: ['slow'] },
    async () => {
      const real = await openRealApp()
      reals.push(real)
      ok(await real.create(TENANT_A))
      ok(await real.accept(TENANT_A, SESSION, 'input-1'))
      ok(await startRun(real, 'start-run-1'))
      const work = await workOf(real)
      const run = activeRun(work)
      expect(work.historyIndex?.attempts.filter(item => item.attempt === run.attempt)).toEqual([
        expect.objectContaining({ run: run.run, attempt: run.attempt, execution: run.execution }),
      ])
      expect(work.historyIndex?.root.session).toBe(SESSION)
    },
  )

  it(
    'on the real provider the attempt a row names is written with it and read back',
    { tags: ['slow'] },
    async () => {
      const real = await openRealApp()
      reals.push(real)
      ok(await real.create(TENANT_A))
      ok(await real.accept(TENANT_A, SESSION, 'input-1'))
      ok(await startRun(real, 'start-run-1'))
      const run = activeRun(await workOf(real))
      ok(await real.accept(TENANT_A, SESSION, 'input-2'))
      const agent = agentPublisher({
        storage: real.storage,
        combination: real.combination,
        domainOf: real.domainOf,
      })
      await agent.admit({
        tenant: TENANT_A,
        session: SESSION,
        execution: run.execution,
        input: 'input-2',
        operation: 'aop-submit-2',
        accepted: evidence('agent/accepted/2'),
        grant: evidence('agent/receipt/2'),
        attachment: 'attachment-1',
        attempt: run.attempt,
      })
      const members = (await workOf(real)).historyIndex?.inputs.find(
        item => item.input === 'input-2',
      )?.members
      expect(members?.map(item => item.attempt)).toEqual([run.attempt])
    },
  )
})
