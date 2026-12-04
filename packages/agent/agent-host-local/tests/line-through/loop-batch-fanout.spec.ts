// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, LoopRecordEntry } from '@omne-harness/agent-contract'
import { reactLoop } from '@omne-harness/agent-contract/testing'
import { testAdoption, testEvidence, testToolDefinition } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { loopJournal, openLoop } from './loop-world.ts'
import { replyText, toolCallBlock, type ModelScript, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const worker = reactLoop({ hear: 'act' })
const CALLS = ['call-a', 'call-b', 'call-c'] as const

function threeCalls(): ModelScript {
  let asked = 0
  return () => {
    asked += 1
    return asked === 1
      ? { parts: CALLS.map(call => toolCallBlock(call)), reason: 'tool-suggestions' }
      : { parts: [replyText('said', 'done')], reason: 'stop' }
  }
}

type Appended = Readonly<{ entries: readonly LoopRecordEntry[]; invoked: number }>

/** Every commit of the loop record that landed, with how many tool calls had been handed over when it was sent. */
function commitsOf(w: W2World): Appended[] {
  const commits: Appended[] = []
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  journal.appendLoop = async input => {
    const invoked = w.tools.invoke.calls.length
    const answer = await append(input)
    if ('ok' in answer) commits.push({ entries: input.append, invoked })
    return answer
  }
  return commits
}

async function openFanout(concurrent: boolean) {
  const later = Promise.withResolvers<void>()
  const w = await openLoop(worlds, worker, {
    model: threeCalls(),
    tool: (() => ({ content: [replyText('read', 'read')], hold: later.promise })) as never,
    toolRequests: {
      describe: async () => ({
        ok: {
          kind: 'tool',
          definition: testToolDefinition(testAdoption('w2-read_file')),
          concurrent,
        },
      }),
    },
  })
  w.admission.always(async () =>
    succeed({ kind: 'allow', evidence: testEvidence('admission/allow') }),
  )
  return { w, commits: commitsOf(w), release: later.resolve }
}

const sentIn = (commit: Appended) => commit.entries.filter(entry => entry.kind === 'sent').length

describe('a batch whose actions may run at the same time', () => {
  it('records the intents of all of them in one commit, before any is handed to Tool', async () => {
    const { w, commits, release } = await openFanout(true)
    await w.createSession('loop-batch-fanout')
    const round = w.runRound(1, 'read three', 30_000)
    await w.until(() => w.tools.invoke.calls.length === 3, 15_000)
    const sending = commits.filter(commit => sentIn(commit) > 0)
    expect(sending.map(sentIn)).toEqual([3])
    expect(sending[0]?.invoked).toBe(0)
    release()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    const results = (await w.modelView()).flatMap(message =>
      message.role === 'tool'
        ? message.blocks.flatMap(block => (block.kind === 'tool_result' ? [block.callId] : []))
        : [],
    )
    expect(results).toEqual([...CALLS])
  })
})

describe('a batch whose actions run one after the other', () => {
  it('records each intent when its turn comes: one commit for each, the next only after the one before ended', async () => {
    const { w, commits, release } = await openFanout(false)
    await w.createSession('loop-batch-serial')
    const round = w.runRound(1, 'read three', 30_000)
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    expect(commits.filter(commit => sentIn(commit) > 0).map(sentIn)).toEqual([1])
    release()
    await round
    expect(await w.lastOutcome()).toBe('completed')
    const sending = commits.filter(commit => sentIn(commit) > 0)
    expect(sending.map(sentIn)).toEqual([1, 1, 1])
    expect(sending.map(commit => commit.invoked)).toEqual([0, 1, 2])
  })
})
