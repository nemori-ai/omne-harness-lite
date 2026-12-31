// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal } from '@omne-harness/agent-contract'
import { fail } from '@omne-harness/operation-result'
import { loopJournal } from './loop-world.ts'
import { openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

/** Another writer gets in before this commit, each time: more often than events of the drive's own are left to wake it. */
const OVERTAKEN = 4

/** Answers so many commits of this operation `changed`, over a record that is then read as moved. */
function overtaken(w: W2World, operation: string): () => boolean {
  const journal = loopJournal(w) as {
    loadLoop: AgentLoopJournal<unknown>['loadLoop']
    appendLoop: AgentLoopJournal<unknown>['appendLoop']
  }
  const load = journal.loadLoop.bind(journal)
  const append = journal.appendLoop.bind(journal)
  let times = 0
  let moved = false
  journal.appendLoop = async input => {
    if (times === OVERTAKEN || input.operation !== operation) return append(input)
    times += 1
    moved = true
    return fail({ kind: 'changed' })
  }
  journal.loadLoop = async input => {
    const read = await load(input)
    if (!moved || 'failure' in read) return read
    moved = false
    return { ok: { ...read.ok, revision: 'moved' as never } }
  }
  return () => times === OVERTAKEN
}

describe('a commit overtaken by another writer', () => {
  it.each([
    ['the message a result is said in', 'loop-2-fed'],
    ['the intent of a call, while the one before it runs on in the background', 'loop-3-sent-1'],
  ])(
    'is written over the record as it now is, with no event and no check: %s',
    async (_, operation) => {
      const hold = Promise.withResolvers<void>()
      const w = await openW2World({
        reconciliationDelaysMs: [3_600_000],
        model: ({ index }) =>
          index === 0
            ? {
                parts: [toolCallBlock('call-a'), toolCallBlock('call-b')],
                reason: 'tool-suggestions',
              }
            : { parts: [replyText('done', 'both read')], reason: 'stop' },
        tool: index => ({
          content: [replyText('readme', 'the readme says hello')],
          ...(index === 0 ? { background: true, hold: hold.promise } : {}),
        }),
      })
      worlds.push(w)
      w.tools.queries.contact.always(() => ({ ok: { kind: 'holding' } }))
      const met = overtaken(w, operation)
      try {
        await w.createSession('overtaken')
        await w.accept('in-1', 'read both')
        await w.until(met, 15_000)
        await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
        expect(w.tools.invoke.calls).toHaveLength(2)
      } finally {
        hold.resolve()
      }
    },
    60_000,
  )
})
