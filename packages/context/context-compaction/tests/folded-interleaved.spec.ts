import { describe, expect, it } from 'vitest'
import {
  assistantMessage,
  entry,
  makeInput,
  runCompaction,
  toolMessage,
  userMessage,
  type Entry,
} from './folded-fixture.ts'

/** Work whose results come late: the person writes, and another call goes out, before the first one is answered. */
function interleaved(rounds: number): readonly Entry[] {
  const made: Entry[] = []
  const add = (message: Entry['message']) =>
    made.push(entry(`e${made.length + 1}`, made.length + 1, message))
  for (let round = 0; round < rounds; round += 1) {
    const [first, second] = [`call_${round}_a`, `call_${round}_b`]
    add(userMessage(`Round ${round}: look at both logs. ${'detail '.repeat(40)}`))
    add(assistantMessage('Reading the first log.', [{ callId: first, name: 'Shell' }]))
    add(assistantMessage('Reading the second one as well.', [{ callId: second, name: 'Shell' }]))
    add(userMessage(`Also mind the timestamps in round ${round}.`))
    add(toolMessage(first, `first log ${'line '.repeat(120)}`))
    add(toolMessage(second, `second log ${'line '.repeat(120)}`))
    add(assistantMessage(`Round ${round} is done: both logs agree.`))
  }
  return made
}

describe('a history where calls and their results lie across each other', () => {
  it('is compacted, with what is retained in the order of the log', async () => {
    const entries = interleaved(24)
    const { request } = makeInput({ entries, window: 20_000 })
    const { outcome } = await runCompaction(request)
    expect(outcome?.kind).toBe('completed')
    if (outcome?.kind !== 'completed') return
    const at = new Map(entries.map(({ ref }, index) => [ref, index]))
    const order = outcome.message.retained.map(ref => at.get(ref) ?? -1)
    expect(order.length).toBeGreaterThan(4)
    expect(order).toEqual(order.toSorted((a, b) => a - b))
  })
})
