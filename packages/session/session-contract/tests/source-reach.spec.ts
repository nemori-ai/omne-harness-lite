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
const NOTHING_UNREAD: SourceReachQuestion['history'] = { uninterpreted: [] }

async function judged(c: Scene, named: readonly InputSourceName[], history = NOTHING_UNREAD) {
  const snapshot = await c.s.read()
  return judgeSourceReach({
    snapshot,
    history,
    execution: c.execution,
    named,
    background: BACKGROUND,
  })
}

describe('whether the background outcomes of a session can still bring an input (SE-46)', () => {
  it('cannot tell while Agent records of this execution are not interpreted yet; those of another execution do not count', async () => {
    const c = await bound()
    const unread = (of: string) => ({
      uninterpreted: [{ execution: of, sequence: '1', consumption: c.consumption, producer }],
    })
    expect(await judged(c, [BACKGROUND], unread(c.execution))).toBe('not-interpreted')
    expect(await judged(c, [BACKGROUND], unread('another'))).toBe('unreachable')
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
    expect(snapshot.backgroundCalls).toMatchObject([{ settled: 'input', input }])
    expect(await judged(c, [BACKGROUND])).toBe('waiting')
    const taken = { ...snapshot, pending: snapshot.pending.filter(item => item !== input) }
    const history = NOTHING_UNREAD
    const named = [BACKGROUND]
    expect(
      judgeSourceReach({
        snapshot: taken,
        history,
        execution: c.execution,
        named,
        background: BACKGROUND,
      }),
    ).toBe('unreachable')
  })

  it('waits whatever the session holds when another source is named too: Session cannot tell of it', async () => {
    const c = await bound()
    expect(await judged(c, [BACKGROUND])).toBe('unreachable')
    expect(await judged(c, [BACKGROUND, OTHER])).toBe('waiting')
    expect(await judged(c, [OTHER])).toBe('waiting')
  })
})
