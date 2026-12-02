// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal } from '@omne-harness/agent-contract'
import { appendedTo, cancelRun, loopJournal } from './loop-world.ts'
import { nextCheck, openW2World, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const stops = (w: W2World) => w.warnings.filter(text => text.startsWith('agent run stopped'))

// The commits of a round with one tool call, a node of each kind: the first whose operation matches is revoked.
const COMMITS = [
  /-execution_started-open$/u,
  /^loop-1-take$/u,
  /^loop-2-ask$/u,
  /-before_model_call-open$/u,
  /^loop-2-issue$/u,
  /^loop-2-prepare-reply$/u,
  /^loop-2-fed$/u,
  /-sent-0$/u,
  /-accepted-0-/u,
  /-said-0$/u,
  /-ask-end$/u,
  /-finish$/u,
] as const

describe('an advance revoked at a commit, whose reason comes some checks later (Agent SPEC 184)', () => {
  it.each(COMMITS.map(pattern => [String(pattern), pattern] as const))(
    'revoked at %s: the drive writes nothing more, and the cancel that comes ends the Run cancelled, with no stop',
    async (_name, pattern) => {
      const w = await openW2World({
        model: a =>
          a.index === 0
            ? { parts: [toolCallBlock('call-a')], reason: 'tool-suggestions' }
            : { parts: [replyText('done', 'read')], reason: 'stop' },
      })
      worlds.push(w)
      const journal = loopJournal(w) as Pick<AgentLoopJournal<unknown>, 'appendLoop'>
      const append = journal.appendLoop.bind(journal)
      let revoked: string | null = null
      journal.appendLoop = input => {
        const operation = String(input.operation)
        if (revoked !== null || !pattern.test(operation)) return append(input)
        revoked = operation
        return Promise.resolve({ failure: { kind: 'stale-advance' } })
      }
      const landed = appendedTo(w)
      await w.createSession('revoked-late')
      await w.accept('in-1', 'read it')
      await w.until(() => revoked !== null, 20_000)
      const at = landed.length
      await nextCheck(w)
      await nextCheck(w)
      expect(landed.slice(at)).toEqual([])
      await cancelRun(w, 'revoked-late-cancel')
      await w.until(async () => (await w.lastOutcome()) !== null, 20_000)
      expect(await w.lastOutcome()).toBe('cancelled')
      expect(stops(w)).toEqual([])
    },
  )
})
