import { expect, vi } from 'vitest'
import {
  expectedRevision,
  type AgentDrivePort,
  type Attendance,
  type InputId,
  type SessionCommand,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  createMemoryInitializationSource,
  createMemorySessionHistorySource,
  createMemorySessionTransactionPair,
  creation,
  evidence,
  operationId,
  succeeded,
  type MemorySessionHistorySource,
} from '@omne-harness/session-contract/testing'
import { fixtureInitializationGuard, type BackendFactory } from './backends.ts'
import { harness, type Harness } from './harness.ts'

export type Pair = ReturnType<typeof createMemorySessionTransactionPair<string>>

function memoryWithHistory() {
  const history = createMemorySessionHistorySource()
  let pair: Pair | null = null
  const factory: BackendFactory = {
    name: 'memory pair with history',
    open: accessCheck => {
      const initialization = createMemoryInitializationSource()
      pair = createMemorySessionTransactionPair<string>({ initialization, history, accessCheck })
      const { transactions, delegated } = pair
      return Promise.resolve({
        name: 'memory pair with history',
        transactions,
        delegated,
        initializationGuards: async command => {
          initialization.controls.register(command, fixtureInitializationGuard(command))
          return succeeded(await initialization.prepare(command), 'initialization source')
        },
        dispose: () => Promise.resolve(),
      })
    },
  }
  return {
    factory,
    history,
    pair: (): Pair => {
      if (pair === null) throw new Error('backend not opened')
      return pair
    },
  }
}

export const read = async (h: Harness): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access()), 'read')

function admitHandOvers(h: Harness, history: MemorySessionHistorySource, pair: () => Pair) {
  h.view.onCommit(async (input, next) => {
    const command: SessionCommand = input.command
    if (
      command.kind !== 'receive' ||
      command.input.fact.kind !== 'input-handover' ||
      command.input.fact.result.kind !== 'accepted'
    )
      return next()
    const fact = command.input.fact
    const receipt = command.input.fact.result.receipt
    const snapshot = await read(h)
    const run = snapshot.run
    if (run.kind !== 'active' || run.advance === null) return next()
    const base = { tenant: snapshot.tenant, session: snapshot.session }
    const entries = () => pair().transactions.controls.entriesOf(base.tenant, base.session)
    const scope = { kind: 'selected' as const, inputs: [fact.input] }
    if (
      !history
        .read(snapshot, entries(), scope)
        .index.executions.some(item => item.execution === fact.execution)
    )
      history.observe({
        ...base,
        run: run.run,
        execution: fact.execution,
        sequence: null,
        revision: '1',
        source: receipt,
        executionEvidence: receipt,
        consequences: [],
      })
    const index = history.read(snapshot, entries(), scope).index
    const attempt = index.attempts.find(item => item.attempt === run.advance?.attempt)
    const execution = index.executions.find(item => item.execution === fact.execution)
    if (attempt === undefined || execution === undefined) throw new Error('no original SE13/SE15')
    history.admit(base, fact.input, {
      ordinal: index.inputs.find(item => item.input === fact.input)?.count ?? '0',
      run: run.run,
      execution: fact.execution,
      operation: command.input.operation,
      accepted: receipt,
      attempt: attempt.attempt,
      runStarted: execution.started,
      attemptStarted: attempt.started,
      attachment: 'fixture-original-attachment',
      grant: evidence('fixture-original-grant'),
    })
    return next()
  })
}

type During = (h: Harness) => Promise<void>

async function take(
  h: Harness,
  pair: () => Pair,
  history: MemorySessionHistorySource,
  untold: During = async () => undefined,
) {
  await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-1']))
  const snapshot = await read(h)
  if (snapshot.run.kind !== 'active') throw new Error('no active Run')
  const run = snapshot.run
  // The step delivers what it takes in its own commit; the take is told after it.
  const step = evidence('step')
  succeeded(
    await h.backend.transactions.commit({
      access: h.access(),
      command: {
        kind: 'recordMessage',
        input: {
          ...h.access(),
          operation: operationId('deliver'),
          participation: {
            execution: run.execution.execution,
            operation: 'agent-step',
            joint: 'delivered',
            written: '1',
            handover: step,
          },
          value: { inputs: ['input-1' as InputId], source: step, admission: step },
        },
      },
      guards: [],
    }),
    'deliver',
  )
  await untold(h)
  const observation = {
    tenant: snapshot.tenant,
    session: snapshot.session,
    run: run.run,
    execution: run.execution.execution,
    sequence: '1',
    revision: '2',
    source: evidence('taken'),
    executionEvidence: evidence('taken-head'),
    consequences: [
      {
        kind: 'input-taken' as const,
        batch: {
          id: 'batch-1' as never,
          ordered: ['input-1' as InputId],
          watermark: evidence('watermark'),
        },
      },
    ],
  }
  history.observe(observation)
  succeeded(await pair().transactions.controls.project(observation, operationId('take')), 'take')
}

async function fail(h: Harness) {
  const taken = await read(h)
  if (taken.run.kind !== 'active') throw new Error('no active Run')
  const finished = succeeded(
    await h.backend.transactions.commit({
      access: h.access(),
      command: {
        kind: 'finishRun',
        input: {
          ...h.access(),
          operation: operationId('finish'),
          run: taken.run.run,
          expected: expectedRevision(taken, 'finishRun'),
          bounded: { kind: 'uninterpretable', evidence: evidence('agent/uninterpretable') },
        },
      },
      guards: [],
    }),
    'finishRun',
  )
  h.instance.committed({
    tenant: taken.tenant,
    session: h.access().session,
    revision: finished.receipt.revision,
    source: finished.receipt.source,
    kinds: ['run.terminal'],
  })
}

/** `session-1` in a Run that took `input-1`; `untold` comes between the delivery and the log telling of the take. */
export async function takenRun(open: Harness[], attendance?: Attendance, untold?: During) {
  const backend = memoryWithHistory()
  const h = await harness({ backend: backend.factory, advance: true })
  open.push(h)
  await h.create('session-1', attendance === undefined ? creation() : { ...creation(), attendance })
  admitHandOvers(h, backend.history, backend.pair)
  const starts: string[] = []
  const handed: InputId[] = []
  const invoke = h.drive.invoke.bind(h.drive)
  const submit = h.drive.submit.bind(h.drive)
  h.drive.invoke = (async input => {
    starts.push(input.execution)
    handed.push(...input.initial)
    return invoke(input)
  }) satisfies AgentDrivePort['invoke']
  h.drive.submit = (async input => {
    handed.push(input.input)
    return submit(input)
  }) satisfies AgentDrivePort['submit']
  await h.accept('input-1')
  await take(h, backend.pair, backend.history, untold)
  return { h, starts, handed, pair: backend.pair }
}

export async function failedAfterTaking(open: Harness[], attendance?: Attendance) {
  const made = await takenRun(open, attendance)
  await fail(made.h)
  return made
}
