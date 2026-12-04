import { describe, expect, it } from 'vitest'
import type {
  ConsumptionId,
  InputSourceName,
  SessionEntriesInterpretation,
} from '@omne-harness/session-contract'
import {
  TESTING_SOURCES,
  evidence,
  operationId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { LIVE_CALL_EVIDENCE_OWNER, liveInputId } from '../src/live-heard.ts'
import { judgeSourceReach, type SourceReachQuestion } from '../src/source-reach.ts'
import { commitEntries, entryCount, newEntries, observation, reminder } from './background-scene.ts'
import { open } from './scene.ts'

// A live call of the loop: its events, gaps and end come back as inputs of one source (C216).
const LIVE = TESTING_SOURCES.live
const BACKGROUND = TESTING_SOURCES.outcome
const OTHER = 'test.other' as InputSourceName
const call = { kind: 'model', call: 'call-live' } as const
const heard = (at: string, said: unknown): SessionEntriesInterpretation => ({
  kind: 'live-heard',
  producer: call,
  at,
  said,
  reminder: reminder(`heard ${at}`),
  source: evidence(`live/${at}`),
})
const EVENT = { call: 'call-live', seq: 1, at: '2026-12-04T00:00:00Z', event: { t: 'started' } }

async function opened(purpose: 'live' | 'main' = 'live') {
  const s = await open()
  const { run, advance } = await s.active()
  const execution = run.execution.execution
  const consumption = 'live-consumption' as ConsumptionId
  const binding = {
    producer: call,
    action: 'loop-call-1',
    consumer: { owner: 'agent', work: `${execution}/s1`, position: 'I3', purpose: 'main' },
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
        source: evidence('call-live'),
        consequences: [
          {
            kind: 'call-registration',
            consumption,
            registration: { kind: 'associated', binding, purpose },
          },
          {
            kind: 'waiting',
            waiting: [{ kind: 'producer', binding, position: binding.consumer.position }],
          },
        ],
      },
      operationId('call-live'),
    ),
    'registration',
  )
  return { s, run: run.run, execution, consumption }
}
type Opened = Awaited<ReturnType<typeof opened>>
const reach = async (c: Opened, named: readonly InputSourceName[], modelEntriesThrough = '0') =>
  judgeSourceReach({
    snapshot: await c.s.read(),
    execution: c.execution,
    toolEntriesThrough: '0',
    modelEntriesThrough,
    named,
    background: BACKGROUND,
    live: LIVE,
  })

describe('the events of a live call become inputs of the live source (C216)', () => {
  it('makes one event one input of the live source, routed to the active Run with the words the producer said', async () => {
    const c = await opened()
    const before = entryCount(c)
    const seen = observation(c, 'e', 0, [[heard('seq-1', EVENT)]], 'model-received')
    succeeded(await commitEntries(c, seen), 'event')
    const added = await newEntries(c, before)
    expect(added.map(entry => entry.kind)).toEqual([
      'message.system_reminder',
      'intake.routed',
      'entries.interpreted',
    ])
    const input = liveInputId(call, 'seq-1')
    expect(added[1]).toMatchObject({
      kind: 'intake.routed',
      input,
      destination: 'current-run',
      run: c.run,
      origin: { owner: LIVE_CALL_EVIDENCE_OWNER, record: 'call-live', revision: 'seq-1' },
      source: { name: LIVE, wakes: true },
      said: EVENT,
    })
    const after = await c.s.read()
    expect(after.pending).toContain(input)
    expect(after.quietInputs ?? []).not.toContain(input)
  })

  it('names each input after its call and where in the call it is, and refuses one of a call that is not live', async () => {
    expect(liveInputId(call, 'seq-1')).toBe(liveInputId({ ...call }, 'seq-1'))
    expect(liveInputId(call, 'seq-1')).not.toBe(liveInputId(call, 'seq-2'))
    expect(liveInputId(call, 'seq-1').startsWith('lv_')).toBe(true)
    const c = await opened('main')
    const seen = observation(c, 'e', 0, [[heard('seq-1', EVENT)]], 'model-received')
    expect(await commitEntries(c, seen)).toMatchObject({ failure: { kind: 'invalid' } })
  })
})

describe('whether a live call can still bring an input (C216)', () => {
  it('waits while a live call of the execution is open, and cannot tell while Model entries are not interpreted', async () => {
    const c = await opened()
    expect(await reach(c, [LIVE])).toBe('waiting')
    expect(await reach(c, [LIVE], '1')).toBe('not-interpreted')
  })

  it('waits while an input of the source is not taken, and is unreachable once the calls ended and every input is taken', async () => {
    const c = await opened()
    succeeded(
      await commitEntries(c, observation(c, 'e', 0, [[heard('seq-1', EVENT)]], 'model-received')),
      'event',
    )
    const ended = await c.s.read()
    const delivered = {
      ...ended,
      consumptions: ended.consumptions.map(item =>
        item.id === c.consumption ? { ...item, delivered: evidence('end') } : item,
      ),
    }
    const asked = { execution: c.execution, toolEntriesThrough: '0', modelEntriesThrough: '1' }
    const judge = (snapshot: SourceReachQuestion['snapshot'], named: readonly InputSourceName[]) =>
      judgeSourceReach({ ...asked, snapshot, named, background: BACKGROUND, live: LIVE })
    expect(judge(delivered, [LIVE])).toBe('waiting')
    const taken = { ...delivered, pending: [] }
    expect(judge(taken, [LIVE])).toBe('unreachable')
    expect(judge(taken, [LIVE, BACKGROUND])).toBe('unreachable')
    expect(judge(taken, [LIVE, OTHER])).toBe('waiting')
    expect(judge(ended, [BACKGROUND])).toBe('unreachable')
  })
})
