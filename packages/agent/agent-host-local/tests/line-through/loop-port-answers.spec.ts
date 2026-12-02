// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, LoopRecordEntry } from '@omne-harness/agent-contract'
import { tenantEquals } from '@omne-harness/legal-identity'
import { TENANT } from './world.ts'
import { appendedTo, loopJournal } from './loop-world.ts'
import { hostService, openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const stops = (w: W2World) => w.warnings.filter(text => text.startsWith('agent run stopped'))

async function replying() {
  const w = await openW2World({
    model: () => ({ parts: [replyText('reply', 'done')], reason: 'stop' }),
  })
  worlds.push(w)
  return w
}

describe('a commit the record answers changed (Agent SPEC 146)', () => {
  it('wrote nothing: the drive reads again, decides again and runs to the end, the entries landing once', async () => {
    const w = await replying()
    const journal = loopJournal(w) as Pick<AgentLoopJournal<unknown>, 'appendLoop'>
    const append = journal.appendLoop.bind(journal)
    let takes = 0
    journal.appendLoop = input => {
      if (String(input.operation) !== 'loop-1-take') return append(input)
      takes += 1
      return takes === 1 ? Promise.resolve({ failure: { kind: 'changed' } }) : append(input)
    }
    const landed: LoopRecordEntry[] = appendedTo(w)
    await w.createSession('changed')
    await w.runRound(1, 'hello', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(takes).toBe(2)
    expect(landed.filter(entry => entry.kind === 'taken')).toHaveLength(1)
    expect(stops(w)).toEqual([])
  })
})

describe('message admission that answers unavailable (Agent SPEC 132, 137, 287)', () => {
  it('prepares the same request again under the tenant of the execution, and looks nothing up', async () => {
    const w = await replying()
    const handoff = hostService(w, 'handoff')
    const prepare = handoff.prepare.bind(handoff)
    const lookup = handoff.lookup.bind(handoff)
    const prepared: Readonly<{ kind: string; own: boolean; request: string }>[] = []
    let lookups = 0
    let away = true
    handoff.prepare = input => {
      const own = tenantEquals(input.tenant, TENANT)
      prepared.push({ kind: input.kind, own, request: JSON.stringify(input.request) })
      const reply = input.kind === 'execution' && input.request.source.kind === 'model-reply'
      if (!reply || !away) return prepare(input)
      away = false
      return Promise.resolve({
        failure: { kind: 'unavailable', owner: 'test-handoff', diagnostic: 'away' },
      })
    }
    handoff.lookup = input => {
      lookups += 1
      return lookup(input)
    }
    await w.createSession('handoff-away')
    await w.runRound(1, 'hello', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    const replies = prepared.filter(item => item.kind === 'execution')
    expect(replies).toHaveLength(2)
    expect(replies[1]?.request).toBe(replies[0]?.request)
    expect(prepared.every(item => item.own)).toBe(true)
    expect(lookups).toBe(0)
    expect(stops(w)).toEqual([])
  })
})
