// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, Authority } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ModelFault } from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { testEvidence } from '@omne-harness/agent/testing'
import { entriesOf, loopJournal } from './loop-world.ts'
import { TENANT } from './world.ts'
import {
  hostService,
  openW2World,
  replyText,
  toolCallBlock,
  type ModelStep,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const STORAGE_REFUSED = { kind: 'invalid', field: 'storage', reason: 'command_limit' } as const
const warned = (w: W2World, prefix: string) => w.warnings.filter(text => text.startsWith(prefix))
const stopped = (w: W2World) => warned(w, 'agent run stopped on a failure')
const endedFailed = (w: W2World) => warned(w, 'agent run ended with a failure')
const waited = (w: W2World) => warned(w, 'agent run waits for a dependency')

// A Run whose record refuses the take and every write after it: the node failure cannot be written as an end, so
// the drive stops. The session may take it up again under a new attachment, to stop again: `stops` holds the
// attachments whose writes were refused, and `reported` waits until as many records were written.
async function refused(name: string) {
  const w = await openW2World({
    model: () => ({ parts: [replyText('reply', 'never asked')], reason: 'stop' }),
  })
  worlds.push(w)
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  let refusing = false
  const stops = new Map<string, Authority>()
  journal.appendLoop = input => {
    refusing ||= String(input.operation) === 'loop-1-take'
    if (!refusing) return append(input)
    stops.set(input.authority.executionAttachment, input.authority)
    return Promise.resolve({ failure: STORAGE_REFUSED })
  }
  await w.createSession(name)
  await w.accept(`${name}-in`, 'hello')
  await w.until(() => stopped(w).length > 0)
  const reported = async () => {
    let seen = { records: stopped(w), refused: [...stops.values()] }
    await w.until(() => {
      seen = { records: stopped(w), refused: [...stops.values()] }
      return seen.refused.length > 0 && seen.records.length >= seen.refused.length
    })
    return seen
  }
  return { w, execution: await w.execution(), stops, reported }
}

describe('a run that stops: its end cannot be written', () => {
  it('writes one named warn record through the host log', async () => {
    const { w, execution, reported } = await refused('stops-once')
    const { records, refused: drives } = await reported()
    const tenant = tenantCodec.encode(TENANT)
    if (!tenant.ok) throw new Error('fixture tenant does not encode')
    expect(records).toHaveLength(drives.length)
    for (const [at, record] of records.entries()) {
      expect(record).toContain(`tenant=${tenant.value} `)
      expect(record).toContain(`instance=${String(drives[at]?.instance)} `)
      expect(record).toContain(`execution=${execution} `)
      expect(record).toContain('failure=invalid')
      expect(record).toContain('diagnostic=field storage: command_limit')
    }
    expect((await entriesOf(w, execution)).some(entry => entry.kind === 'finished')).toBe(false)
  })

  // The stopped drive gave its slot back, so the runtime holds nothing at the ordered stop: the stop settles.
  it('settles the ordered stop: the stopped execution is no longer held by the runtime', async () => {
    const { w, stops, reported } = await refused('stops-then-quiesce')
    const { records, refused: drives } = await reported()
    expect(records).toHaveLength(drives.length)
    expect(await w.stopHost()).toEqual({ kind: 'settled' })
    expect(stopped(w).length).toBeLessThanOrEqual(stops.size)
  })
})

describe('a run that ends with a failure', () => {
  async function ending(step: ModelStep) {
    const w = await openW2World({ model: () => step })
    worlds.push(w)
    await w.createSession('ends-failed')
    await w.runRound(1, 'go', 60_000)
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

describe('a run that waits on a dependency', () => {
  const answered = (text: string): ModelStep => ({
    parts: [replyText('said', text)],
    reason: 'stop',
  })

  it('warns once for the wait, however often the drive checks it again, naming the owner and why', async () => {
    const w = await openW2World({ model: () => answered('conditions came back') })
    worlds.push(w)
    const conditions = hostService(w, 'conditions')
    const read = conditions.read.bind(conditions)
    let down = 3
    conditions.read = input => {
      if (down === 0) return read(input)
      down -= 1
      const why = {
        kind: 'unavailable',
        owner: 'agentConditions',
        diagnostic: 'conditions are down',
      } as const
      return Promise.resolve(fail(why))
    }
    await w.createSession('waits-once')
    await w.runRound(1, 'go', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(down).toBe(0)
    const execution = await w.execution()
    const [record, ...more] = waited(w)
    expect(more).toEqual([])
    expect(record).toContain(`execution=${execution} step=call-0 `)
    expect(record).toContain('owner=agentConditions diagnostic=conditions are down')
  })

  it('names the dependency inside the Model that cannot admit the call, not the Model alone', async () => {
    const w = await openW2World({ model: () => answered('admitted at last') })
    worlds.push(w)
    const calls = hostService(w, 'models').calls
    const admit = calls.admit.bind(calls)
    let down = 2
    calls.admit = input => {
      if (down === 0) return admit(input)
      down -= 1
      const why = {
        kind: 'unavailable',
        dependency: 'model-capacity',
        diagnostic: 'the tenant share is full',
      } as const
      return Promise.resolve(fail(why))
    }
    await w.createSession('names-dependency')
    await w.runRound(1, 'go', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    const [record] = waited(w)
    expect(record).toContain(
      'owner=@omne-harness/model diagnostic=model-capacity: the tenant share is full',
    )
  })

  it('warns once while admission cannot answer for the actions the model proposed', async () => {
    const w = await openW2World({
      model: a =>
        a.index === 0
          ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
          : answered('read it'),
      tool: () => ({ content: [replyText('readme', 'the readme')] }),
    })
    worlds.push(w)
    let down = 3
    w.admission.always(async input => {
      if (down === 0)
        return succeed({ kind: 'allow', evidence: testEvidence(`allow/${input.action}`) })
      down -= 1
      return succeed({ kind: 'unavailable', diagnostic: 'admission is down' })
    })
    await w.createSession('admission-waits')
    await w.runRound(1, 'read the readme', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(down).toBe(0)
    // Other waits of the run (Tool asked whether it still holds the call) are their own.
    const admission = waited(w).filter(line => line.includes('owner=agentActionAdmission'))
    expect(admission).toHaveLength(1)
    expect(admission[0]).toContain('owner=agentActionAdmission diagnostic=admission is down')
  })

  it('asks admission again as soon as its wake settles, long before the next check instant (#2419)', async () => {
    const w = await openW2World({
      // Ten minutes between checks: only the wake can bring the second question within the round.
      reconciliationDelaysMs: [600_000],
      model: a =>
        a.index === 0
          ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
          : answered('read it'),
      tool: () => ({ content: [replyText('readme', 'the readme')] }),
    })
    worlds.push(w)
    const registered = Promise.withResolvers<void>()
    let done = false
    void registered.promise.then(() => (done = true))
    const unavailable: number[] = []
    let allowedAt = 0
    w.admission.always(async input => {
      if (done) {
        allowedAt ||= Date.now()
        return succeed({ kind: 'allow', evidence: testEvidence(`allow/${input.action}`) })
      }
      // The registration ends 300 ms after the first question, whatever is asked in between.
      if (unavailable.push(Date.now()) === 1) setTimeout(registered.resolve, 300)
      return succeed({
        kind: 'unavailable',
        diagnostic: 'the declaration is being registered',
        wake: registered.promise,
      })
    })
    await w.createSession('admission-wakes')
    await w.runRound(1, 'read the readme', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(unavailable.length).toBeGreaterThan(0)
    // Asked again within a second of the registration ending, not at the next check ten minutes on.
    expect(allowedAt - unavailable[0]! - 300).toBeLessThan(1_000)
  })
})
