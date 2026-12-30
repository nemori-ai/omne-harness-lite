// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentJournal, AgentLoopJournal } from '@omne-harness/agent-contract'
import { agentJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import { loopJournal } from './loop-world.ts'
import { ok } from './world.ts'
import { nextCheck, openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const twoCalls = (index: number) =>
  index === 0
    ? {
        parts: [toolCallBlock('call-a'), toolCallBlock('call-b')],
        reason: 'tool-suggestions' as const,
      }
    : { parts: [replyText('done', 'both read')], reason: 'stop' as const }

describe('a loop execution that waits for the results of its Tool calls', () => {
  it('asks Tool again at each check while it waits for a call of a batch, without reading or writing its record', async () => {
    const hold = Promise.withResolvers<void>()
    const w = await openW2World({
      model: admission => twoCalls(admission.index),
      tool: () => ({ content: [replyText('readme', 'the readme says hello')], hold: hold.promise }),
    })
    worlds.push(w)
    w.tools.queries.contact.always(() => ({ ok: { kind: 'holding' } }))
    const journal = loopJournal(w) as {
      loadLoop: AgentLoopJournal<unknown>['loadLoop']
      appendLoop: AgentLoopJournal<unknown>['appendLoop']
    }
    const load = journal.loadLoop.bind(journal)
    const append = journal.appendLoop.bind(journal)
    const { output } = w.ctx.get(agentJournalKey) as Pick<AgentJournal<unknown>, 'output'>
    const events = output.events.bind(output)
    // Where the wait under way listens from: past every event its drive has read its record for.
    let listensAfter: string | null = null
    output.events = input => {
      listensAfter = input.after
      return events(input)
    }
    const touched = { loads: 0, commits: 0 }
    journal.loadLoop = input => {
      touched.loads += 1
      return load(input)
    }
    journal.appendLoop = input => {
      touched.commits += 1
      return append(input)
    }
    try {
      await w.createSession('quiet-wait')
      await w.accept('in-1', 'read both')
      // The scope allows one call at a time: the second action of the batch waits behind the first.
      await w.until(() => w.tools.invoke.calls.length === 1)
      const asked = () => w.tools.queries.contact.calls.length
      await nextCheck(w)
      await w.until(() => asked() >= 2)
      // The events of the drive's own last commit wake it to read its record once more: count from after that.
      const execution = await w.execution()
      await w.until(async () => {
        const read = output.read({ ...w.agentAccess, execution, after: listensAfter, limit: 1 })
        const unheard = ok(await read)
        return unheard.kind === 'page' && unheard.events.length === 0
      })
      const before = { ...touched }
      const from = asked()
      // Each check the clock brings asks Tool once more.
      for (let check = 1; check <= 4; check += 1) {
        await nextCheck(w)
        await w.until(() => asked() >= from + check)
      }
      expect(touched).toEqual(before)
      expect(w.tools.invoke.calls).toHaveLength(1)
    } finally {
      hold.resolve()
    }
    await w.until(async () => (await w.lastOutcome()) === 'completed')
    expect(w.tools.invoke.calls).toHaveLength(2)
  }, 60_000)

  it('does not invoke the Tool action when the host was given no source', async () => {
    const w = await openW2World({
      model: admission =>
        admission.index === 0
          ? { parts: [toolCallBlock('call-a')], reason: 'tool-suggestions' }
          : { parts: [replyText('done', 'no tool then')], reason: 'stop' },
      toolSource: false,
    })
    worlds.push(w)
    await w.createSession('no-source')
    await w.runRound(1, 'read it', 60_000)
    expect(w.tools.invoke.calls).toHaveLength(0)
  })
})
