// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { scriptedCompaction } from './compaction-world.ts'
import { openLoop, resolvedBy } from './loop-world.ts'
import { replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Reply = Readonly<{ blocked?: string; actions?: readonly { id: string }[] }>

// The loop compacts when model() says the request needs it, then asks again; actions are acted as they come.
const compacting: LoopScript = async call => {
  await call('take')
  let reply = (await call('model')) as Reply
  for (;;) {
    if (reply.blocked === 'needs-compaction') await call('compact')
    else if ((reply.actions ?? []).length > 0)
      await call('act', { ids: (reply.actions ?? []).map(action => action.id) })
    else break
    reply = (await call('model')) as Reply
  }
  return call('finish')
}

// The first reply is long enough that the next request needs compaction; the reply after it ends the round.
const LONG = 'memo '.repeat(1_200)
const LOST = {
  kind: 'unavailable',
  dependency: 'compaction-link',
  diagnostic: 'the answer was lost',
}

describe('a compaction service whose answer is lost on its way back (Agent SPEC 215)', () => {
  it.each(['admit', 'acknowledge'] as const)(
    'a lost answer to %s is taken back under the original task: one task, run once, and the round ends',
    async lost => {
      const compaction = scriptedCompaction(() => 'summary')
      const { service } = compaction
      const admitted: string[] = []
      const acknowledged: string[] = []
      let dropped = false
      const dropOnce = <T>(answer: T, at: typeof lost): T => {
        if (lost !== at || dropped) return answer
        dropped = true
        return { failure: LOST } as T
      }
      const losing: typeof service = {
        ...service,
        async admit(input) {
          admitted.push(JSON.stringify(input.request.ref))
          return dropOnce(await service.admit(input), 'admit')
        },
        async acknowledge(input) {
          acknowledged.push(JSON.stringify([input.ref, input.operation]))
          return dropOnce(await service.acknowledge(input), 'acknowledge')
        },
      }
      let asked = 0
      const w = await openLoop(worlds, compacting, {
        model: () =>
          ++asked === 1
            ? {
                parts: [replyText('long', LONG), toolCallBlock('call-read')],
                reason: 'tool-suggestions',
              }
            : { parts: [replyText('done', 'done')], reason: 'stop' },
        tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
        compaction: losing,
        earlier: 'session',
        measure: input => Math.ceil(JSON.stringify(input).length / 4),
      })
      const judged = resolvedBy(w)
      await w.createSession(`compaction-lost-${lost}`)
      await w.runRound(1, 'read it', 60_000)
      expect(await w.lastOutcome()).toBe('completed')
      expect(dropped).toBe(true)
      expect(compaction.requests).toHaveLength(1)
      expect(admitted).toHaveLength(1)
      // Each acknowledge, the one whose answer was lost and the ones after it, is of the one task under one operation.
      expect(new Set(acknowledged).size).toBe(1)
      expect(judged.filter(item => item.source === 'context-transition')).toEqual([
        { source: 'context-transition', decision: 'prepared' },
      ])
      expect(asked).toBe(2)
    },
  )
})
