// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

/** The first commit that saves such a delivery never reaches the store, and its answer is unknown. */
function lost(prefix: string) {
  const operations: string[] = []
  const wrapStorage = (storage: SqlStorage): SqlStorage => ({
    ...storage,
    commit: async (request, options) => {
      const saves = new RegExp(`"(${prefix}[0-9a-f]{64}(?:-[0-9]+)?)"`, 'u')
      const operation = saves.exec(JSON.stringify(request.commands))?.[1]
      if (operation === undefined) return storage.commit(request, options)
      operations.push(operation)
      return operations.length === 1
        ? { kind: 'unknown', identity: request.identity, diagnostic: null }
        : storage.commit(request, options)
    },
  })
  return { wrapStorage, operations }
}

describe('a result whose saving is left unknown, the store having written nothing', () => {
  it.each([
    ['of a model call', 'received-'],
    ['of a tool call', 'received-tool-'],
  ])(
    '%s is saved once all the same, and the run ends',
    async (_case, prefix) => {
      const { wrapStorage, operations } = lost(prefix)
      const last = Promise.withResolvers<void>()
      const w = await openW2World({
        model: ({ index }) =>
          index === 0
            ? { parts: [toolCallBlock('call-a')], reason: 'tool-suggestions' }
            : { parts: [replyText('done', 'read')], reason: 'stop', hold: last.promise },
        tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
        defaultDelayMs: 20,
        wrapStorage,
      })
      worlds.push(w)
      await w.createSession('reception-unknown')
      await w.accept('in-1', 'read it')
      await w.until(() => w.modelCalls.length === 2, 45_000)
      const read = await w.probeEntries.read({
        ...w.agentAccess,
        execution: await w.execution(),
        after: null,
        limit: 100,
      })
      if ('failure' in read) throw new Error(read.failure.kind)
      const kept = read.ok.items.flatMap(({ entry }) =>
        entry.kind === 'received' ? [entry.delivery.producer] : [],
      )
      expect(kept).toEqual(['model', 'tool'])
      expect(operations[1]).toBe(`${operations[0]}-1`)
      last.resolve()
      await w.until(async () => (await w.lastOutcome()) === 'completed', 45_000)
      expect(w.tools.invoke.calls).toHaveLength(1)
    },
    60_000,
  )
})
