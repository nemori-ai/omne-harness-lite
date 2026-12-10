// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import type {
  AgentJournalReading,
  AgentLoopJournal,
  AgentMaterials,
  LoopData,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { agentJournalKey, agentMaterialsKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import { appendedTo, loopJournal, openLoop } from './loop-world.ts'
import { preparedRequest, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const leave = { to: 'out', set: { out: 'answer.text' } } as const
const TWO: LoopData = {
  start: 'take',
  vars: { heard: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'both' } } },
    both: {
      kind: 'map',
      over: '["A.md", "B.md"]',
      join: 'settle',
      body: {
        start: 'read',
        vars: { out: null },
        nodes: {
          read: {
            kind: 'tool',
            name: '"read_file"',
            arguments: '{"path": item}',
            exits: { result: leave, failed: leave, blocked: leave },
          },
          out: { kind: 'return', value: 'out' },
        },
      },
      exits: { done: { to: 'end', set: { heard: 'answer.results.map(each, each.value)' } } },
    },
    end: { kind: 'finish', reply: 'json(heard)', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
}

describe('a call whose intent is written again after its first commit was answered changed (AG-63)', () => {
  it('keeps the request it hands over under a new identity: the run ends, both calls are issued once, nothing stops', async () => {
    let first = Promise.withResolvers<void>()
    const w = await openLoop(worlds, TWO, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: index => {
        if (index === 0) first.resolve()
        return { content: [replyText(`read-${index}`, `file ${index}`)] }
      },
    })
    const journal = loopJournal(w) as Pick<AgentLoopJournal<unknown>, 'appendLoop'>
    const append = journal.appendLoop.bind(journal)
    let refused = 0
    journal.appendLoop = async input => {
      const issuing = String(input.operation) === 'loop-3-issue'
      if (!issuing || refused > 0) return append(input)
      refused += 1
      await first.promise
      await new Promise(resolve => setTimeout(resolve, 400))
      return { failure: { kind: 'changed' } }
    }
    const landed: LoopRecordEntry[] = appendedTo(w)
    await w.createSession('intent-again')
    await w.accept('in-1', 'go')
    await w.until(() => w.endedRuns().length === 1, 20_000)
    first = Promise.withResolvers<void>()
    expect(refused).toBe(1)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    const issued = landed.flatMap(entry => (entry.kind === 'issued' ? [entry.call] : []))
    expect(issued.filter(call => call === 2 || call === 3).sort()).toEqual([2, 3])
    expect(w.warnings.filter(text => /^agent run (stopped|ended)/u.test(text))).toEqual([])
  })

  it('keeps a request prepared differently the second time under its own identity, though the record did not move', async () => {
    let prepared = 0
    const w = await openLoop(worlds, TWO, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: index => ({ content: [replyText(`read-${index}`, `file ${index}`)] }),
      toolRequests: {
        prepare: async input => {
          const request = preparedRequest(input)
          const again = input.action === 'loop-call-3' && (prepared += 1) > 1
          return {
            ok: again ? { ...request, label: { ...request.label, preview: 'again' } } : request,
          }
        },
      },
    })
    const journal = loopJournal(w) as Pick<AgentLoopJournal<unknown>, 'appendLoop'>
    const append = journal.appendLoop.bind(journal)
    let refused = 0
    journal.appendLoop = input => {
      if (String(input.operation) !== 'loop-3-issue' || refused > 0) return append(input)
      refused += 1
      return Promise.resolve({ failure: { kind: 'changed' } })
    }
    await w.createSession('prepared-again')
    await w.accept('in-1', 'go')
    await w.until(() => w.endedRuns().length === 1, 20_000)
    expect(refused).toBe(1)
    expect(prepared).toBeGreaterThan(1)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })
})

describe('a port that answers a call of the decider with a fault (Agent SPEC 187)', () => {
  it('ends the run failed at the node of that call, with the kind of the fault', async () => {
    const w = await openLoop(worlds, TWO, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: index => ({ content: [replyText(`read-${index}`, `file ${index}`)] }),
    })
    type Materials = Pick<AgentMaterials<unknown, ContentBlock>, 'preserve'>
    const materials = w.ctx.get(agentMaterialsKey) as unknown as Materials
    const preserve = materials.preserve.bind(materials)
    materials.preserve = input =>
      input.identity.endsWith('/request')
        ? Promise.resolve({ failure: { kind: 'invalid', field: 'identity', reason: 'refused' } })
        : preserve(input)
    await w.createSession('port-fault')
    await w.accept('in-1', 'go')
    await w.until(() => w.endedRuns().length === 1, 20_000)
    const [ended] = w.endedRuns()
    expect(await w.runEnd(ended!.run)).toMatchObject({
      conclusion: 'fail',
      failure: {
        kind: 'node-failed',
        node: 'both/read',
        category: 'rejected',
        failureKind: 'invalid',
      },
    })
  })

  it('names the node of no call when the fault is of none, after calls were worked on', async () => {
    let said = false
    const w = await openLoop(worlds, straightLoop(['take', 'model'], { finish: 'said' }), {
      model: () => {
        said = true
        return { parts: [replyText('said', 'said')], reason: 'stop' }
      },
      tool: () => ({ content: [] }),
    })
    type Inputs = Pick<AgentJournalReading<unknown>, 'inputs'>
    const journal = w.ctx.get(agentJournalKey) as unknown as Inputs
    const inputs = journal.inputs.bind(journal)
    journal.inputs = input =>
      said
        ? Promise.resolve({ failure: { kind: 'invalid', field: 'watermark', reason: 'refused' } })
        : inputs(input)
    await w.createSession('fault-of-no-call')
    await w.accept('in-1', 'go')
    await w.until(() => w.endedRuns().length === 1, 20_000)
    const [ended] = w.endedRuns()
    expect(await w.runEnd(ended!.run)).toMatchObject({
      conclusion: 'fail',
      failure: {
        kind: 'node-failed',
        node: 'loop:tested',
        category: 'rejected',
        failureKind: 'invalid',
      },
    })
  })
})
