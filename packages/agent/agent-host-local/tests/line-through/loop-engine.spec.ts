// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData } from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import { ok } from './world.ts'
import { openW2World, replyText, type ToolScript, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const README = 'the readme says hello'
const slowRead: ToolScript = () => ({ content: [replyText('readme', README)], delayMs: 800 })

async function openLooped(scripts: Readonly<Record<string, LoopScript>>, chosen: string) {
  const loops = scriptedLoops<unknown>(scripts)
  const w = await openW2World({
    reception: 'routed',
    model: () => {
      throw new Error('a session that chose a loop asks the Model nothing here')
    },
    tool: slowRead,
    loops,
  })
  worlds.push(w)
  loops.choose(chosen)
  return w
}

async function recordOf(w: W2World) {
  const journal = w.ctx.get(agentLoopJournalKey)
  if (journal === undefined) throw new Error('no loop journal is assembled')
  return ok(await journal.loadLoop({ ...w.agentAccess, execution: await w.execution() }))
}

describe('a session that chose a loop', () => {
  it('is driven by its decider: one input taken, one tool call, the reply in history', async () => {
    const answers: LoopData[] = []
    const reader: LoopScript = async call => {
      const taken = await call('take')
      const read = await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      answers.splice(0, answers.length, taken, read)
      return call('finish', `read: ${(read as { text: string }).text}`)
    }
    const w = await openLooped({ reader }, 'reader')
    await w.createSession('loop-reader')
    const round = w.runRound(1, 'read the readme', 30_000)
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const pending = await recordOf(w)
    expect(pending.entries.map(entry => entry.kind)).toEqual(['adopted', 'taken', 'fed', 'issued'])
    expect(pending.entries[0]).toMatchObject({
      kind: 'adopted',
      adoption: { name: 'reader', version: '1' },
    })
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.modelCalls).toEqual([])
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(answers).toMatchObject([
      { inputs: [{ text: 'read the readme' }] },
      { ok: true, text: README },
    ])
    const replies = (await w.modelView()).filter(message => message.role === 'assistant')
    expect(replies.at(-1)?.blocks).toMatchObject([{ kind: 'text', text: `read: ${README}` }])
  })

  it('stops at the call where a replay asks otherwise than the record holds', async () => {
    let runs = 0
    const drifting: LoopScript = async call => {
      runs += 1
      await call('take')
      const name = runs >= 3 ? 'list_files' : 'read_file'
      await call('tool', { name, arguments: { path: 'README.md' } })
      return call('finish', 'never reached on the record')
    }
    const w = await openLooped({ drifting }, 'drifting')
    await w.createSession('loop-drift')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(await w.runEnd(ended.run)).toMatchObject({
      conclusion: 'fail',
      failure: { kind: 'node-failed', node: 'loop:drifting', category: 'invariant' },
    })
    expect(JSON.stringify(await w.runEnd(ended.run))).toContain(
      'call 2: the record has tool read_file, not tool list_files',
    )
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})
