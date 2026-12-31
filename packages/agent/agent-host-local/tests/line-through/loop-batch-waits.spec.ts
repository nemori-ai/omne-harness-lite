// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { testAdoption, testToolDefinition } from '@omne-harness/agent/testing'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  openW2World,
  preparedRequest,
  replyText,
  toolCallBlock,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Requests = Required<NonNullable<W2Options['toolRequests']>>
const SOURCE: Requests = {
  describe: async () =>
    succeed({ kind: 'tool', definition: testToolDefinition(testAdoption('w2-read_file')) }),
  prepare: async input => succeed(preparedRequest(input)),
}

describe('a batch over a trusted request source that is away', () => {
  it.each(['describe', 'prepare'] as const)(
    'says what it waits for where the source cannot %s, sends nothing, and goes on once it is back',
    async step => {
      let down = true
      const away = fail({ kind: 'unavailable', owner: 'toolCatalog', diagnostic: 'not now' })
      const w = await openW2World({
        model: ({ index }) =>
          index === 0
            ? { parts: [toolCallBlock('call-a')], reason: 'tool-suggestions' }
            : { parts: [replyText('done', 'read')], reason: 'stop' },
        tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
        toolRequests: {
          [step]: async (input: never) => (down ? away : SOURCE[step](input)),
        },
      })
      worlds.push(w)
      await w.createSession(`${step}-away`)
      await w.accept('in-1', 'go')
      const said = () => w.warnings.filter(line => line.includes('toolCatalog'))
      await w.until(() => said().length > 0, 15_000)
      expect(said()).toEqual([expect.stringContaining('waits for a dependency')])
      expect(w.tools.invoke.calls).toHaveLength(0)
      down = false
      await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
      await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
    },
    60_000,
  )
})
