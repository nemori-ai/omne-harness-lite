// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import type { LoopData } from '@omne-harness/agent-contract'
import { operationId, ordinaryInput } from '@omne-harness/session-contract/testing'
import { openLoop } from './loop-world.ts'
import { intakeAccess, ok } from './world.ts'
import type { W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const SAID = { from: 'sess-a', agent: 'researcher', relation: 'child', text: 'found three' }

/** Takes one input and replies with who said it, as its producer said it. */
const graph: LoopData = {
  start: 'take',
  vars: { out: '' },
  nodes: {
    take: {
      kind: 'take',
      exits: {
        taken: {
          to: 'end',
          set: { out: 'answer.inputs[0].said.from' },
        },
      },
    },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
}

it('a loop reads what the producer of an input said, field by field, from the input it took', async () => {
  const w = await openLoop(worlds, graph, {
    model: () => ({ parts: [], reason: 'stop' as const }),
  })
  await w.createSession('loop-said')
  ok(
    await w.intake.work.accept({
      ...intakeAccess,
      operation: operationId('said-accept'),
      value: { ...ordinaryInput('said-1', 'go'), said: SAID },
    }),
  )
  await w.until(() => w.endedRuns().length === 1, 30_000)
  const replies = (await w.modelView()).filter(message => message.role === 'assistant')
  expect(
    replies.map(message => message.blocks.map(block => ('text' in block ? block.text : ''))),
  ).toEqual([['sess-a']])
})
