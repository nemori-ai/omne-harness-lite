import { describe, expect, it } from 'vitest'
import type { InputSourceName } from '@omne-harness/session-contract'
import { TESTING_SOURCES, succeeded } from '@omne-harness/session-contract/testing'
import { backgroundInputId } from '../src/background-outcome.ts'
import { judgeSourceReach, type SourceReachQuestion } from '../src/source-reach.ts'
import {
  backgrounded,
  bound,
  commitEntries,
  execution,
  observation,
  outcome,
  producer,
  type Scene,
} from './background-scene.ts'

// SE-46: «cannot arrive» only for the background outcomes Session makes inputs of, and only once none can come.
const BACKGROUND = TESTING_SOURCES.outcome
const OTHER = 'test.other' as InputSourceName

async function judged(c: Scene, named: readonly InputSourceName[], toolEntriesThrough = '0') {
  const snapshot = await c.s.read()
  const question: SourceReachQuestion = {
    snapshot,
    execution: c.execution,
    toolEntriesThrough,
    modelEntriesThrough: '0',
    named,
    background: BACKGROUND,
    live: [],
  }
  return judgeSourceReach(question)
}

describe('whether the background outcomes of a session can still bring an input (SE-46)', () => {
  it('cannot tell while the execution holds entries from Tool past what Session consumed', async () => {
    const c = await bound()
    expect(await judged(c, [BACKGROUND], '1')).toBe('not-interpreted')
    expect(await judged(c, [BACKGROUND], '0')).toBe('unreachable')
    succeeded(await commitEntries(c, observation(c, 'p', 0, [[backgrounded]])), 'placeholder')
    expect(await judged(c, [BACKGROUND], '1')).toBe('waiting')
    expect(await judged(c, [BACKGROUND], '2')).toBe('not-interpreted')
  })

  it('waits while a call is in the background: before its settlement and acceptance, and after them while the input is not taken', async () => {
    const c = await bound()
    succeeded(await commitEntries(c, observation(c, 'p', 0, [[backgrounded]])), 'placeholder')
    expect(await judged(c, [BACKGROUND])).toBe('waiting')
    succeeded(await commitEntries(c, observation(c, 'r', 1, [[execution, outcome()]])), 'outcome')
    const snapshot = await c.s.read()
    const input = backgroundInputId(producer, 'rv-1')
    expect(snapshot.backgroundPlaceholders).toEqual([])
    expect(snapshot.pending).toContain(input)
    expect(snapshot.backgroundCalls).toMatchObject([
      { settled: 'input', input, ended: 'completed' },
    ])
    expect(await judged(c, [BACKGROUND])).toBe('waiting')
    const taken = { ...snapshot, pending: snapshot.pending.filter(item => item !== input) }
    const question: SourceReachQuestion = {
      snapshot: taken,
      execution: c.execution,
      toolEntriesThrough: '2',
      modelEntriesThrough: '0',
      named: [BACKGROUND],
      background: BACKGROUND,
      live: [],
    }
    expect(judgeSourceReach(question)).toBe('unreachable')
  })

  it('reads what Session consumed of this execution on the channel of Tool entries, not of another execution or channel', async () => {
    const c = await bound()
    const snapshot = await c.s.read()
    const decoys = [
      { execution: 'another-execution', channel: 'tool-received', position: '9', through: '9' },
      { execution: c.execution, channel: 'model-received', position: '9', through: '9' },
      ...(snapshot.entriesProgress ?? []),
    ]
    const question = {
      snapshot: { ...snapshot, entriesProgress: decoys },
      execution: c.execution,
      toolEntriesThrough: '3',
      modelEntriesThrough: '0',
      named: [BACKGROUND],
      background: BACKGROUND,
      live: [],
    } as SourceReachQuestion
    expect(judgeSourceReach(question)).toBe('not-interpreted')
  })

  it('answers unreachable for a snapshot that holds no background placeholders at all', async () => {
    const c = await bound()
    const older: Record<string, unknown> = { ...(await c.s.read()) }
    delete older['backgroundPlaceholders']
    const question = {
      snapshot: older,
      execution: c.execution,
      toolEntriesThrough: '0',
      named: [BACKGROUND],
      background: BACKGROUND,
      live: [],
    } as unknown as SourceReachQuestion
    expect(judgeSourceReach(question)).toBe('unreachable')
  })

  it('waits whatever the session holds when another source is named too: Session cannot tell of it', async () => {
    const c = await bound()
    expect(await judged(c, [BACKGROUND])).toBe('unreachable')
    expect(await judged(c, [BACKGROUND, OTHER])).toBe('waiting')
    expect(await judged(c, [OTHER])).toBe('waiting')
  })
})
