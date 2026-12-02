// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentLoopJournal,
  AgentMaterials,
  LoopJournalCommit,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { agentMaterialsKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail } from '@omne-harness/operation-result'
import type { ToolInvokeOutcome } from '@omne-harness/tool-contract'
import { appendedTo, loopJournal, openLoop } from './loop-world.ts'
import { replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Reply = Readonly<{ actions: readonly Readonly<{ id: string }>[] }>
const worker: LoopScript = async call => {
  await call('take')
  let reply = (await call('model')) as Reply
  while (reply.actions.length > 0) {
    await call('act', { ids: reply.actions.map(action => action.id) })
    reply = (await call('model')) as Reply
  }
  return call('finish')
}

const REFUSED: ToolInvokeOutcome = {
  kind: 'rejected',
  failure: { kind: 'invalid', field: 'request', reason: 'the arguments do not match' },
}
const DOWN = { kind: 'unavailable', owner: 'test', diagnostic: 'queue_full' } as const

type Journal = Pick<AgentLoopJournal<unknown>, 'appendLoop' | 'loadLoop'>
type Materials = Pick<AgentMaterials<unknown, ContentBlock>, 'preserve' | 'read'>

const intends = (input: LoopJournalCommit<unknown>) =>
  input.effects.some(
    effect => effect.pending.kind === 'tool' && effect.pending.association === 'intent',
  )
const refusedSlot = (input: LoopJournalCommit<unknown>) =>
  input.append.some(entry => entry.kind === 'slot' && entry.slot.kind === 'refused')

// One action the model asks for, refused for good by Tool; the model is asked once more and the run completes.
async function refusing(name: string, patch: (w: W2World) => void = () => {}) {
  let asked = 0
  const w = await openLoop(worlds, worker, {
    model: () =>
      (asked += 1) === 1
        ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'done')], reason: 'stop' },
  })
  w.tools.invoke.always(async () => REFUSED)
  patch(w)
  const landed = appendedTo(w)
  await w.createSession(name)
  await w.accept('in-1', 'read it')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 30_000)
  const slots = landed.flatMap((entry: LoopRecordEntry) =>
    entry.kind === 'slot' ? [entry.slot.kind] : [],
  )
  return { slots, requests: w.tools.invoke.calls.map(call => call.request) }
}

// Only a refusal of a call with no taken or unknown attempt gets the refused slot (Agent SPEC 255).
describe('a refusal after a step that is no attempt of the call', () => {
  it('refuses the call Tool refuses after it answered unavailable: the wait is no attempt, Tool gets the request twice', async () => {
    const { slots, requests } = await refusing('refused-after-unavailable', w =>
      w.tools.invoke.once(async () => ({
        kind: 'rejected',
        failure: { kind: 'unavailable', dependency: 'tool', diagnostic: 'not now' },
      })),
    )
    expect(slots).toEqual(['refused'])
    expect(requests).toHaveLength(2)
    expect(requests[1]).toEqual(requests[0])
  })

  it('refuses the call Tool refuses after its request material could not be read before the first hand-over', async () => {
    let failed = 0
    const { slots, requests } = await refusing('refused-after-material', w => {
      const materials = w.ctx.get(agentMaterialsKey) as unknown as Materials
      const preserve = materials.preserve.bind(materials)
      const read = materials.read.bind(materials)
      const kept = new Set<string>()
      materials.preserve = async input => {
        const stored = await preserve(input)
        const tool =
          input.value.kind === 'facts' && input.value.schema.name === 'fixed-tool-request'
        if ('ok' in stored && tool && input.identity.endsWith('/request'))
          kept.add(stored.ok.record)
        return stored
      }
      materials.read = async input => {
        if (failed > 0 || !kept.has(input.source.record)) return read(input)
        failed += 1
        return fail(DOWN)
      }
    })
    expect(failed).toBe(1)
    expect(slots).toEqual(['refused'])
    expect(requests).toHaveLength(1)
  })

  it('refuses the call Tool refuses after the record could not be read between its intent and the first hand-over', async () => {
    let failed = 0
    const { slots, requests } = await refusing('refused-after-record', w => {
      const journal = loopJournal(w) as Journal
      const append = journal.appendLoop.bind(journal)
      const load = journal.loadLoop.bind(journal)
      let intended = false
      journal.appendLoop = async input => {
        const answer = await append(input)
        if ('ok' in answer && intends(input)) intended = true
        return answer
      }
      journal.loadLoop = async input => {
        if (!intended || failed > 0) return load(input)
        failed += 1
        return fail(DOWN)
      }
    })
    expect(failed).toBe(1)
    expect(slots).toEqual(['refused'])
    expect(requests).toHaveLength(1)
  })

  it('refuses the call Tool refuses after the commit of its intent answered unknown', async () => {
    let unknown = 0
    const { slots, requests } = await refusing('refused-after-unknown-intent', w => {
      const journal = loopJournal(w) as Journal
      const append = journal.appendLoop.bind(journal)
      journal.appendLoop = async input => {
        const answer = await append(input)
        if (!('ok' in answer) || !intends(input) || unknown > 0) return answer
        unknown += 1
        return fail({ kind: 'commit-unknown', operation: input.operation })
      }
    })
    expect(unknown).toBe(1)
    expect(slots).toEqual(['refused'])
    expect(requests).toHaveLength(1)
  })

  it('refuses the call whose refused slot could not be saved at first: Tool gets the request once more, and refuses it again', async () => {
    let refused = 0
    const { slots, requests } = await refusing('refused-slot-unsaved', w => {
      const journal = loopJournal(w) as Journal
      const append = journal.appendLoop.bind(journal)
      journal.appendLoop = async input => {
        if (!refusedSlot(input) || refused > 0) return append(input)
        refused += 1
        return fail(DOWN)
      }
    })
    expect(refused).toBe(1)
    expect(slots).toEqual(['refused'])
    expect(requests).toHaveLength(2)
    expect(requests[1]).toEqual(requests[0])
  })
})
