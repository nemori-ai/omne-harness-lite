// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { waitedToolCall } from './loop-world.ts'
import { openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const HOUR_MS = 3_600_000
const DOWN = { kind: 'unavailable', dependency: 'toolRuntime', diagnostic: 'cannot say' }

// One step that reads a file, its result held until `hold` lets go, then a reply that ends the round.
async function reading(hold: Promise<unknown>, delays?: readonly number[]) {
  const w = await openW2World({
    model: a =>
      a.index === 0
        ? { parts: [toolCallBlock('call-a')], reason: 'tool-suggestions' }
        : { parts: [replyText('done', 'read')], reason: 'stop' },
    tool: () => ({ content: [replyText('readme', 'the readme says hello')], hold }),
    ...(delays === undefined ? {} : { reconciliationDelaysMs: delays }),
  })
  worlds.push(w)
  return w
}

const completed = async (w: W2World) => {
  await w.until(async () => (await w.lastOutcome()) !== null, 30_000)
  return w.lastOutcome()
}

describe('a Tool call this process handed over (Agent SPEC 113)', () => {
  it('is not asked about when the wait for its result begins', async () => {
    const hold = Promise.withResolvers<void>()
    // No check comes on its own within the test: an ask could only come with the start of the wait.
    const w = await reading(hold.promise, [HOUR_MS])
    w.tools.queries.contact.always(() => ({ ok: { kind: 'holding' } }))
    try {
      await w.createSession('tool-just-handed')
      await w.accept('in-1', 'read it')
      await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
      const execution = await w.execution()
      await w.until(
        () =>
          waitedToolCall(w, execution).then(
            () => true,
            () => false,
          ),
        15_000,
      )
      await new Promise(resolve => setTimeout(resolve, 1_000))
      expect(w.tools.queries.contact.calls).toEqual([])
    } finally {
      hold.resolve()
    }
    expect(await completed(w)).toBe('completed')
  })
})

describe('a Tool that cannot answer whether it holds a call (Agent SPEC 113, 132)', () => {
  it('is a dependency wait: the call is asked about again at later checks and not handed over again', async () => {
    const hold = Promise.withResolvers<void>()
    const w = await reading(hold.promise)
    const asked: string[] = []
    w.tools.queries.contact.always(() => {
      asked.push(w.clock.now())
      return (asked.length <= 3 ? { failure: DOWN } : { ok: { kind: 'holding' } }) as never
    })
    try {
      await w.createSession('tool-unanswered')
      await w.accept('in-1', 'read it')
      await w.until(() => asked.length >= 4, 20_000)
      expect(new Set(asked.slice(0, 3)).size, 'asked again at later checks').toBeGreaterThan(1)
      const waits = w.warnings.filter(text => text.startsWith('agent run waits for a dependency'))
      expect(waits).toContainEqual(expect.stringContaining('owner=toolRuntime'))
      expect(w.tools.invoke.calls).toHaveLength(1)
    } finally {
      hold.resolve()
    }
    expect(await completed(w)).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})

describe('a Tool that says a call has a result that is not in yet (Agent SPEC 113)', () => {
  it('is waited on: the call is not handed over again and its result ends the round', async () => {
    const hold = Promise.withResolvers<void>()
    const w = await reading(hold.promise)
    w.tools.queries.contact.always(() => ({ ok: { kind: 'settled' } }))
    try {
      await w.createSession('tool-settled')
      await w.accept('in-1', 'read it')
      await w.until(() => w.tools.queries.contact.calls.length >= 3, 20_000)
      expect(w.tools.invoke.calls).toHaveLength(1)
    } finally {
      hold.resolve()
    }
    expect(await completed(w)).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})
