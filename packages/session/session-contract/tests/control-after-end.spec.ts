import { describe, expect, it } from 'vitest'
import {
  deriveSessionOperation,
  type ConsumptionId,
  type ControlIntent,
  type ProducerFact,
  type ProducerRef,
  type RunId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  evidence,
  operationId,
  pendingReasonsOf,
  refused,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { decideControl } from '../src/decide-management.ts'
import { decodeEntry } from '../src/entries.ts'
import { open, scene } from './scene.ts'

const MODEL: ProducerRef = { kind: 'model', call: 'model-call-1' }
const TOOL: Extract<ProducerRef, { kind: 'tool' }> = { kind: 'tool', call: 'tool-call-1' }

/** An active Run whose execution registered one call and waits on it. */
async function withCall(producer: ProducerRef = MODEL) {
  const s = await open()
  const { run, advance } = await s.active()
  const execution = run.execution.execution
  const purpose = producer.kind === 'tool' ? ('action' as const) : ('main' as const)
  const binding = {
    producer,
    action: 'act',
    consumer: { owner: 'session', work: 'w', position: 'p', purpose },
    request: evidence('request'),
    initiatingAttempt: advance.attempt,
  }
  succeeded(
    await s.project(
      {
        ...s.base,
        run: run.run,
        execution,
        revision: '1',
        sequence: '1',
        source: evidence('call'),
        consequences: [
          {
            kind: 'call-registration',
            consumption: 'c-model-call-1' as ConsumptionId,
            registration: { kind: 'associated', binding, purpose } as never,
          },
          { kind: 'waiting', waiting: [{ kind: 'producer', binding, position: 'p' }] },
        ],
      },
      operationId('call'),
    ),
    'call',
  )
  const end = (outcome: 'failed' | 'cancelled') =>
    s.project(
      {
        ...s.base,
        run: run.run,
        execution,
        revision: '2',
        sequence: '2',
        source: evidence('ended'),
        consequences: [
          {
            kind: 'ended',
            outcome,
            cause: evidence('cause'),
            disposition: evidence('disposition'),
            end: null,
          },
        ],
      },
      operationId('ended'),
    )
  const refusedFact = async (control: string): Promise<ProducerFact> => {
    const held = (await s.read()).executions?.find(item => item.run === run.run)
    if (held?.terminal == null) throw new Error('the Run has no terminal')
    return {
      kind: 'control-refused',
      control: operationId(control),
      execution,
      source: held.terminal.evidence,
    }
  }
  const receive = async (control: string) => {
    const fact = await refusedFact(control)
    const operation = deriveSessionOperation({ kind: 'fact', fact })
    return s.commit({ kind: 'receive', input: { ...s.base, operation, fact } })
  }
  const cancel = () =>
    s.commit({
      kind: 'cancelRun',
      input: {
        ...s.base,
        operation: operationId('cancel'),
        run: run.run as RunId,
        urgency: 'graceful',
      },
    })
  const stop = (name = 'stop') =>
    s.commit({
      kind: 'stopCall',
      input: { ...s.base, operation: operationId(name), producer: MODEL },
    })
  const background = () =>
    s.commit({
      kind: 'control',
      input: {
        ...s.base,
        operation: operationId('background'),
        intent: { kind: 'background-tool', producer: TOOL },
      },
    })
  const settle = async () => {
    const fact: ProducerFact = { kind: 'execution', producer, source: evidence('final-delivery') }
    const operation = deriveSessionOperation({ kind: 'fact', fact })
    return s.commit({ kind: 'receive', input: { ...s.base, operation, fact } })
  }
  const controls = async () =>
    (await s.read()).controls.map(({ state, pending }) => ({ state, pending }))
  return { s, end, receive, cancel, stop, background, settle, controls }
}

describe('a control after the execution that would answer it has ended (SE-10)', () => {
  it.each(['failed', 'cancelled'] as const)(
    'the end of the execution, read as %s after the cancel took the Run, reconciles the cancel that still awaited its call',
    async outcome => {
      const w = await withCall()
      succeeded(await w.cancel(), 'cancel')
      expect(await w.controls()).toEqual([{ state: 'propagating', pending: [MODEL] }])
      succeeded(await w.end(outcome), 'ended')
      expect(await w.controls()).toEqual([{ state: 'reconciled', pending: [] }])
    },
  )

  it('before its end is read the fact changes nothing: a stop of its call may still be recorded', async () => {
    const w = await withCall()
    succeeded(await w.cancel(), 'cancel')
    expect(['invalid', 'unavailable']).toContain(refused(await w.receive('cancel'), 'receive').kind)
    expect(await w.controls()).toEqual([{ state: 'propagating', pending: [MODEL] }])
  })

  it('a stop asked of a call of an execution already read out is reconciled by the fact, once', async () => {
    const w = await withCall()
    succeeded(await w.cancel(), 'cancel')
    succeeded(await w.end('failed'), 'ended')
    const asked = succeeded(await w.stop(), 'stop')
    if (asked.answer.kind !== 'requested') return expect(asked.answer.kind).toBe('requested')
    expect((await w.controls()).at(-1)).toEqual({ state: 'propagating', pending: [MODEL] })
    succeeded(await w.receive('stop'), 'receive')
    expect((await w.controls()).at(-1)).toEqual({ state: 'reconciled', pending: [] })
    const revision = (await w.s.read()).revision
    succeeded(await w.receive('stop'), 'receive again')
    expect((await w.s.read()).revision).toBe(revision)
  })

  it('a move to the background still on its way when the execution ends is let go by its end', async () => {
    const w = await withCall(TOOL)
    succeeded(await w.background(), 'background')
    expect(await w.controls()).toEqual([{ state: 'propagating', pending: [TOOL] }])
    succeeded(await w.end('failed'), 'ended')
    expect(await w.controls()).toEqual([{ state: 'reconciled', pending: [] }])
  })

  it('a move to the background of a call that has ended is refused where it is asked, and leaves no control', async () => {
    const w = await withCall(TOOL)
    succeeded(await w.settle(), 'the final delivery of the call')
    const before = (await w.s.read()).revision
    expect(refused(await w.background(), 'background')).toMatchObject({
      kind: 'invalid',
      field: 'intent',
      reason: 'the call has ended',
    })
    expect(await w.controls()).toEqual([])
    expect((await w.s.read()).revision).toBe(before)
  })

  it('an archive of a session at rest is reconciled where it is asked and leaves nothing to look after', async () => {
    const s = scene()
    await s.create()
    succeeded(
      await s.commit({
        kind: 'control',
        input: { ...s.base, operation: operationId('archive'), intent: { kind: 'archive' } },
      }),
      'archive',
    )
    const snapshot = await s.read()
    expect(snapshot.lifecycle).toBe('archived')
    expect(snapshot.controls).toMatchObject([{ state: 'reconciled', pending: [] }])
    expect(pendingReasonsOf(snapshot)).not.toContain('controls')
  })

  it('an archive that ends a Run or names a call stays on its way until they answer', async () => {
    const w = await withCall()
    succeeded(
      await w.s.commit({
        kind: 'control',
        input: { ...w.s.base, operation: operationId('archive'), intent: { kind: 'archive' } },
      }),
      'archive',
    )
    expect(await w.controls()).toEqual([{ state: 'propagating', pending: [MODEL] }])
    expect(pendingReasonsOf(await w.s.read())).toContain('controls')
    succeeded(await w.end('cancelled'), 'ended')
    expect(await w.controls()).toEqual([{ state: 'reconciled', pending: [] }])
  })
})

describe('an archive is reconciled where it is asked only when nobody is left to answer it (SE-10)', () => {
  const WAIT = { consumption: 'c-intent', position: 'p' }
  const INTENT = {
    consumption: WAIT.consumption,
    registration: {
      kind: 'tool-intent',
      action: 'act',
      request: evidence('request'),
      initiatingAttempt: null,
      purpose: 'action',
    },
  }
  const atRest = async () => {
    const s = scene()
    await s.create()
    return s.read()
  }
  const running = async () => {
    const s = await open()
    await s.active()
    return s.read()
  }
  const calling = async () => (await withCall()).s.read()
  const waiting = async () =>
    ({
      ...(await atRest()),
      callWaits: [WAIT],
      callRegistrations: [INTENT],
    }) as unknown as WorkSnapshot

  const stateOf = (snapshot: WorkSnapshot, intent: ControlIntent) => {
    const decision = decideControl(snapshot, intent, operationId('archive'), { compaction: null })
    if (decision.kind !== 'entries') return decision.kind
    return decision.entries.flatMap(entry => {
      const read = decodeEntry(entry)
      return 'ok' in read && read.ok.kind === 'control.requested' ? [read.ok.progress.state] : []
    })
  }

  it('a stop of words that have not started is reconciled where it is asked', async () => {
    const run = 'run-before' as RunId
    const goingOn = { input: 'input-next', runs: [run] }
    const snapshot = { ...(await atRest()), goingOn } as unknown as WorkSnapshot
    const stop: ControlIntent = {
      kind: 'control',
      value: { kind: 'cancel-run', run, urgency: 'graceful' },
    }
    expect(stateOf(snapshot, stop)).toEqual(['reconciled'])
  })

  it.each([
    ['at rest', atRest, 'reconciled'],
    ['with a Run under way and no call out', running, 'propagating'],
    ['with a call out', calling, 'propagating'],
    ['with a tool intent still waiting and no Run', waiting, 'propagating'],
  ])('a session %s', async (_name, of, state) => {
    const snapshot = await of()
    expect(stateOf(snapshot, { kind: 'control', value: { kind: 'archive' } })).toEqual([state])
    expect(stateOf(snapshot, { kind: 'auto-archive', idleEvidence: evidence('idle') })).toEqual([
      state,
    ])
  })
})
