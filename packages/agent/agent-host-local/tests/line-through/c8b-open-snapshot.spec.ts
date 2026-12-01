// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, LoopRecordRead } from '@omne-harness/agent-contract'
import { loopJournal } from './loop-world.ts'
import { replyText, toolCallBlock, openW2World, type W2World } from './w2-world.ts'

const ROUNDS = 60
const TIERS = [5, 20, 60] as const

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

// The entries of the record grow with the Run by design; what the load holds besides them is its open work.
type Held = Readonly<{ effects: number; controls: number; handoffs: number; bytes: number }>

const heldOf = (read: LoopRecordRead): Held => ({
  effects: read.effects.length,
  controls: read.controls.length,
  handoffs: read.handoff === null ? 0 : 1,
  bytes: Buffer.byteLength(JSON.stringify([read.effects, read.controls, read.handoff]), 'utf8'),
})

const larger = (left: Held | undefined, right: Held): Held =>
  left === undefined
    ? right
    : {
        effects: Math.max(left.effects, right.effects),
        controls: Math.max(left.controls, right.controls),
        handoffs: Math.max(left.handoffs, right.handoffs),
        bytes: Math.max(left.bytes, right.bytes),
      }

describe('the record the Agent loads holds its open work only', () => {
  it('holds as many effects, controls and handoffs at step 60 as at step 5 of one Run', async () => {
    let round = 0
    const largest = new Map<number, Held>()
    const w = await openW2World({
      model: admission => {
        round = admission.index + 1
        return admission.index < ROUNDS
          ? { parts: [toolCallBlock(`tc-${admission.index}`)], reason: 'tool-suggestions' }
          : { parts: [replyText('done', 'every file read')], reason: 'stop' }
      },
      tool: index => ({ content: [replyText(`tool-${index}`, `the content of file ${index}`)] }),
      defaultDelayMs: 20,
      earlier: 'session',
      // Four calls a step: take, model, act, batch_ready.
      maxLoopCalls: 4 * (ROUNDS + 2),
    })
    worlds.push(w)
    const journal = loopJournal(w) as { loadLoop: AgentLoopJournal<unknown>['loadLoop'] }
    const load = journal.loadLoop.bind(journal)
    journal.loadLoop = async input => {
      const answer = await load(input)
      if ('ok' in answer) {
        const finishing = answer.ok.state.kind === 'settling' || answer.ok.state.kind === 'ended'
        if (!finishing) largest.set(round, larger(largest.get(round), heldOf(answer.ok)))
      }
      return answer
    }
    await w.createSession('c8b-open-snapshot')
    await w.runRound(1, `read the ${ROUNDS} files one by one`, 900_000)

    expect(await w.lastOutcome()).toBe('completed')
    const tiers = TIERS.map(tier => largest.get(tier))
    expect(tiers.every(item => item !== undefined)).toBe(true)
    const [first, ...rest] = tiers as Held[]
    for (const later of rest) {
      expect({ ...later, bytes: 0 }).toEqual({ ...first!, bytes: 0 })
      expect(later.bytes).toBeLessThanOrEqual(first!.bytes + 2048)
    }
  }, 1_200_000)
})
