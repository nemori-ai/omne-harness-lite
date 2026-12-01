// @module-tag slow
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentExecutionId, AgentLoopJournal } from '@omne-harness/agent-contract'
import { agentExecutionRecoveryKey } from '@omne-harness/agent-cordis-contract/cordis'
import { TENANT } from './world.ts'
import { appendedTo, entriesOf, loopJournal } from './loop-world.ts'
import { evidenceOf, hostService, openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const model = () => ({ parts: [replyText('reply', 'the reply')], reason: 'stop' as const })

async function attachmentOf(w: W2World, execution: AgentExecutionId) {
  const recovery = w.ctx.get(agentExecutionRecoveryKey)
  if (recovery === undefined) throw new Error('no execution recovery is assembled')
  const status = await recovery.status({ ...w.agentAccess, execution })
  return 'ok' in status ? status.ok.executionAttachment : null
}

describe('a node fault in the record whose end the live drive did not write (Agent SPEC 182)', () => {
  it('the next process only closes the execution: it takes no input, prepares nothing, calls nothing, and ends it with the fault', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-fault-resume-')))
    roots.push(root)
    const first = await openW2World({ model, root })
    // The first preparation cannot fit: the record answers the model call failed, a fault of the execution.
    const requests = hostService(first, 'requests')
    const prepare = requests.prepare.bind(requests)
    requests.prepare = async input => {
      const answer = await prepare(input)
      if (!('ok' in answer)) return answer
      const { id, purpose, position, source, state, schema } = answer.ok
      const diagnostic = 'the fixed content alone exceeds the window'
      const unfit = { id, purpose, position, source, state, schema, diagnostic }
      return { ok: { ...unfit, kind: 'cannot-fit', reason: 'fixed' } }
    }
    const landed = appendedTo(first)
    // Once the fault is in the record nothing more lands: the process goes before the end is written.
    const journal = loopJournal(first) as Pick<AgentLoopJournal<unknown>, 'appendLoop'>
    const append = journal.appendLoop.bind(journal)
    let held = 0
    journal.appendLoop = input => {
      const faulted = landed.some(entry => entry.kind === 'fed' && entry.answer.kind === 'failed')
      if (!faulted) return append(input)
      held += 1
      const failure = { kind: 'unavailable', owner: 'test-journal', diagnostic: 'going' } as const
      return Promise.resolve({ failure })
    }
    await first.createSession('fault-resume')
    await first.accept('in-1', 'say something')
    await first.until(() => held > 0, 20_000)
    const execution = await first.execution()
    const before = await entriesOf(first, execution)
    expect(before.some(entry => entry.kind === 'finished')).toBe(false)
    const lost = await attachmentOf(first, execution)
    if (lost === null) throw new Error('the execution has no attachment')
    await first.close()

    const w = await openW2World({
      model,
      root,
      lostContact: instance => (instance === lost.instance ? evidenceOf('w2/process-gone') : null),
      deployedTenants: [TENANT],
    })
    worlds.push(w)
    const after = appendedTo(w)
    await w.until(() => w.endedRuns().length === 1, 60_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['failed'])
    const moved = ['taken', 'asked', 'issued', 'fed', 'sent', 'compacting']
    expect(after.filter(entry => moved.includes(entry.kind))).toEqual([])
    expect(after.at(-1)).toMatchObject({
      kind: 'finished',
      outcome: { kind: 'fail', failure: { kind: 'cannot-fit', reason: 'fixed' } },
    })
    expect(w.modelCalls).toEqual([])
  }, 150_000)
})
