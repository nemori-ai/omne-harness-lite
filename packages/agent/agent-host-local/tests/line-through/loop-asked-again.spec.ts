// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData } from '@omne-harness/agent-contract'
import { appendedTo, openLoop } from './loop-world.ts'
import { replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const OUTPUT = {
  type: 'object',
  properties: { corrected: { type: 'string' } },
  required: ['corrected'],
  additionalProperties: false,
}
const end = { to: 'finish' }
const ends = {
  truncated: end,
  interrupted: end,
  no_reply: end,
  not_taken: end,
  rejected: end,
  lost: end,
  needs_compaction: end,
  blocked: end,
}
/** Answers, then goes through `between`, then asks the same model about its own answer. */
const rechecking = (between: Readonly<Record<string, LoopData>> = {}): LoopData => ({
  start: 'take',
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'answer' } } },
    answer: {
      kind: 'model',
      exits: { ...ends, reply: { to: Object.keys(between)[0] ?? 'review' } },
    },
    ...between,
    review: { kind: 'model', output: OUTPUT, exits: { ...ends, reply: end } },
    finish: { kind: 'finish', exits: { vetoed: { to: 'finish', back: 'budget' } } },
  },
})

async function ran(graph: LoopData, name: string) {
  const w = await openLoop(worlds, graph, {
    model: ({ index }) => ({
      parts: [replyText(`r${index}`, index === 0 ? 'four' : '{"corrected":""}')],
      reason: 'stop',
    }),
  })
  const landed = appendedTo(w)
  await w.createSession(`asked-again-${name}`)
  await w.accept('in-1', 'what is two and two')
  await w.until(() => w.endedRuns().length === 1)
  const view = (await w.modelView()).map(({ role, id, blocks }) => ({
    role: id.endsWith('_again') ? 'asked again' : role,
    seen: blocks.map(block => block.visibility.toHuman),
  }))
  const roles = view.map(({ role }) => role)
  return {
    outcomes: w.endedRuns().map(run => run.outcome),
    since: view.slice(roles.indexOf('assistant')),
    written: landed.filter(entry => entry.kind === 'again-reminded').length,
  }
}

describe('a model node that follows a reply with nothing said since', () => {
  it('asks after a line of the system: no request ends with a reply of the agent, and the person does not see the line', async () => {
    const { outcomes, since, written } = await ran(rechecking(), 'plain')
    expect(outcomes).toEqual(['completed'])
    expect(since).toEqual([
      { role: 'assistant', seen: [true] },
      { role: 'asked again', seen: [false] },
      { role: 'assistant', seen: [true] },
    ])
    expect(written).toBe(1)
  })

  it('says it also when the step between took no input', async () => {
    const between = { again: { kind: 'take', exits: { taken: { to: 'review' } } } }
    const { since } = await ran(rechecking(between), 'empty-take')
    expect(since.map(({ role }) => role)).toEqual(['assistant', 'asked again', 'assistant'])
  })
})
