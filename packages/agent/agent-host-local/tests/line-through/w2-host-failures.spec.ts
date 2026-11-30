// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentExecutionId, AgentLoopJournal } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ModelFault } from '@omne-harness/model-contract'
import { entriesOf, loopJournal } from './loop-world.ts'
import { TENANT, ok } from './world.ts'
import { openW2World, replyText, type ModelStep, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const STORAGE_REFUSED = { kind: 'invalid', field: 'storage', reason: 'command_limit' } as const
const warned = (w: W2World, prefix: string) => w.warnings.filter(text => text.startsWith(prefix))
const stopped = (w: W2World) => warned(w, 'agent run stopped on a failure')
const endedFailed = (w: W2World) => warned(w, 'agent run ended with a failure')

// A Run whose record refuses the take and every write after it: the node failure cannot be written as an end, so
// the drive stops.
async function refused(name: string) {
  const w = await openW2World({
    model: () => ({ parts: [replyText('reply', 'never asked')], reason: 'stop' }),
  })
  worlds.push(w)
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  let refusing = false
  journal.appendLoop = input => {
    refusing ||= String(input.operation) === 'loop-1-take'
    return refusing ? Promise.resolve({ failure: STORAGE_REFUSED }) : append(input)
  }
  await w.createSession(name)
  await w.accept(`${name}-in`, 'hello')
  await w.until(() => stopped(w).length > 0)
  return { w, execution: await w.execution() }
}

async function attachmentOf(w: W2World, execution: AgentExecutionId) {
  const read = ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution }))
  if (read.executionAttachment === null) throw new Error('the execution has no attachment')
  return read.executionAttachment
}

describe('a run that stops: its end cannot be written', () => {
  it('writes one named warn record through the host log', async () => {
    const { w, execution } = await refused('stops-once')
    const { instance } = await attachmentOf(w, execution)
    const tenant = tenantCodec.encode(TENANT)
    if (!tenant.ok) throw new Error('fixture tenant does not encode')
    const [record, ...more] = stopped(w)
    expect(more).toEqual([])
    expect(record).toContain(`tenant=${tenant.value} `)
    expect(record).toContain(`instance=${instance} `)
    expect(record).toContain(`execution=${execution} `)
    expect(record).toContain('node=loop')
    expect(record).toContain('failure=invalid')
    expect(record).toContain('diagnostic=field storage: command_limit')
    expect((await entriesOf(w, execution)).some(entry => entry.kind === 'finished')).toBe(false)
  })

  // The stopped drive gave its slot back, so the runtime holds nothing at the ordered stop: the stop settles.
  it('settles the ordered stop: the stopped execution is no longer held by the runtime', async () => {
    const { w } = await refused('stops-then-quiesce')
    expect(await w.stopHost()).toEqual({ kind: 'settled' })
    expect(stopped(w)).toHaveLength(1)
  })
})

describe('a run that ends with a failure', () => {
  async function ending(step: ModelStep) {
    const w = await openW2World({ model: () => step })
    worlds.push(w)
    await w.createSession('ends-failed')
    await w.runRound(1, 'go', 15_000)
    expect(await w.lastOutcome()).toBe('failed')
    const execution = await w.execution()
    return { w, execution }
  }

  it('a Model call failed on connect-timeout: one warn names the execution and the fault, no retry', async () => {
    const fault: ModelFault = {
      cause: 'upstream-unavailable',
      diagnostic: 'connect-timeout',
      upstreamStatus: null,
    }
    const { w, execution } = await ending({ parts: [], reason: 'stop', fault })
    const [record, ...more] = endedFailed(w)
    expect(more).toEqual([])
    expect(record).toContain(`execution=${execution} `)
    expect(record).toContain('instance=')
    expect(record).toContain('failure=no-reply fault=upstream-unavailable ')
    expect(record).toContain('connect-timeout')
    expect(stopped(w)).toEqual([])
    expect(w.modelCalls).toHaveLength(1)
  })

  it('negative control: a call that completed without content warns with no-reply', async () => {
    const { w } = await ending({ parts: [], reason: 'stop' })
    const [record, ...more] = endedFailed(w)
    expect(more).toEqual([])
    expect(record).toContain('failure=no-reply fault=none ')
    expect(w.modelCalls).toHaveLength(1)
  })
})
