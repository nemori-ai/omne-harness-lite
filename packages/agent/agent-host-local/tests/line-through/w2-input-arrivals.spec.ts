// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import { intakeAccess, ok } from './world.ts'
import { openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

it('puts what came from elsewhere into the very step it is asked for, once for each step, and goes on when that fails', async () => {
  const asked: string[] = []
  const w: W2World = await openW2World({
    model: ({ index }) =>
      index === 0
        ? { parts: [toolCallBlock('call-a')], reason: 'tool-suggestions' }
        : { parts: [replyText(`reply-${index}`, 'done')], reason: 'stop' },
    inputArrivals: {
      async bringIn({ execution }) {
        asked.push(execution)
        if (asked.length === 1) throw new Error('it cannot be told now')
        await w.accept('from-elsewhere', 'a file was changed')
        await w.until(async () =>
          ok(await w.probe.readWork(intakeAccess)).handed.some(input => input === 'from-elsewhere'),
        )
        return { isMore: true }
      },
    },
  })
  worlds.push(w)
  await w.createSession('arrivals')
  await w.runRound(1, 'do it', 20_000)
  expect(w.modelCalls).toHaveLength(2)
  expect(asked).toHaveLength(2)
  const [ended] = w.endedRuns()
  expect(ended?.outcome).toBe('completed')
  expect(await w.batchesTaken(ended!.run as never)).toEqual([
    [expect.any(String)],
    ['from-elsewhere'],
  ])
}, 60_000)
