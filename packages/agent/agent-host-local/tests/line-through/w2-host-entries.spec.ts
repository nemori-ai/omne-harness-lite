// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import {
  decodeActionId,
  decodeAgentOperationId,
  type Access,
  type AgentExecutionId,
} from '@omne-harness/agent-contract'
import { testAdoption, testEvidence } from '@omne-harness/agent/testing'
import { agentJournalKey, agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import { loopJournal } from './loop-world.ts'
import { ok, strangerAccess } from './world.ts'
import { openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const operation = (text: string) => ok(decodeAgentOperationId(text))
const stranger = { principal: strangerAccess.principal, tenant: strangerAccess.tenant }

// A Run whose Model call is held: its execution is driven by a runtime of this host, and waits.
async function running(name: string) {
  const hold = Promise.withResolvers<void>()
  const w = await openW2World({
    model: () => ({ parts: [replyText('reply', 'held')], reason: 'stop', hold: hold.promise }),
  })
  worlds.push(w)
  await w.createSession(name)
  await w.accept(`${name}-in`, 'hello')
  await w.until(() => w.modelCalls.length === 1)
  const execution = await w.execution()
  // The refusals the next access checks give, by operation and principal; every other check is allowed.
  const refusals: { operation: string; principal: unknown }[] = []
  w.access.check.always(input => {
    const at = refusals.findIndex(
      item =>
        item.operation === input.operation &&
        (item.principal === undefined || item.principal === input.access.principal),
    )
    if (at < 0) return { kind: 'allowed', evidence: testEvidence(`access/${input.operation}`) }
    refusals.splice(at, 1)
    return { kind: 'denied' }
  })
  const controls = async () =>
    ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution })).controls
  return {
    w,
    execution,
    controls,
    refuseNext: (op: string, principal?: unknown) => refusals.push({ operation: op, principal }),
    release: () => hold.resolve(),
  }
}

const cancel = (who: Access<unknown>, execution: AgentExecutionId, name: string) => ({
  ...who,
  execution,
  operation: operation(name),
  command: { kind: 'cancel' as const, reason: testEvidence(name) },
})

describe('the control entry on an execution that a runtime of this host drives', () => {
  it('writes nothing again on a retry of the same control operation', async () => {
    const { w, execution, controls, release } = await running('entry-retry')
    const control = w.ctx.get('agentExecutionControl')
    if (control === undefined) throw new Error('agentExecutionControl is not provided')
    const first = ok(await control.control(cancel(w.agentAccess, execution, 'cancel-retried')))
    // The engine derives controls of its own from the cancel; the retried one is kept once.
    const kept = async () =>
      (await controls()).filter(record => record.operation === operation('cancel-retried'))
    expect(await kept()).toHaveLength(1)
    const retry = () => control.control(cancel(w.agentAccess, execution, 'cancel-retried'))
    expect(await retry()).toEqual({ ok: first })
    expect(await retry()).toEqual({ ok: first })
    expect(await kept()).toHaveLength(1)
    release()
  })

  it('still refuses another tenant and a refused principal, and saves no control', async () => {
    const { w, execution, controls, refuseNext, release } = await running('entry-refusals')
    const control = w.ctx.get('agentExecutionControl')
    if (control === undefined) throw new Error('agentExecutionControl is not provided')
    expect(await control.control(cancel(stranger, execution, 'cancel-foreign'))).toMatchObject({
      failure: { kind: 'denied' },
    })
    refuseNext('control')
    expect(await control.control(cancel(w.agentAccess, execution, 'cancel-refused'))).toEqual({
      failure: { kind: 'denied', action: 'control' },
    })
    expect(await controls()).toEqual([])
    expect(w.modelCalls).toHaveLength(1)
    release()
  })

  it('advances nothing for a request the principal check refused: the Journal is not asked at all', async () => {
    const { w, execution, controls, refuseNext, release } = await running('entry-intruder')
    // Each method the entry could reach is replaced in place on the service, to see who asks it.
    type Asked = (input: { principal: unknown }) => unknown
    const watched = [
      [w.ctx.get(agentJournalKey), ['control', 'recordControl']],
      [w.ctx.get(agentLoopJournalKey), ['loadLoop', 'appendLoop']],
    ] as const
    const asked: string[] = []
    for (const [service, methods] of watched) {
      const journal = service as unknown as Record<string, Asked>
      for (const method of methods) {
        const original = journal[method]!.bind(journal)
        journal[method] = input => {
          if (input.principal === 'intruder') asked.push(method)
          return original(input)
        }
      }
    }
    const control = w.ctx.get('agentExecutionControl')
    if (control === undefined) throw new Error('agentExecutionControl is not provided')
    const intruder = { ...w.agentAccess, principal: 'intruder' }
    refuseNext('control', 'intruder')
    expect(await control.control(cancel(intruder, execution, 'cancel-intruder'))).toEqual({
      failure: { kind: 'denied', action: 'control' },
    })
    expect(asked).toEqual([])
    expect(await controls()).toEqual([])
    release()
  })
})

describe('AG-32 the nested action entry on an execution that a runtime of this host drives', () => {
  it('refuses another tenant, and a principal the runtime may not be asked by', async () => {
    const { w, execution, refuseNext, release } = await running('nested-refusals')
    const nested = w.ctx.get('agentNestedActions')
    if (nested === undefined) throw new Error('agentNestedActions is not provided')
    const ask = (who: Access<unknown>) => ({
      ...who,
      execution,
      parent: ok(decodeActionId('action-parent')),
      ordinal: 1,
      target: {
        definition: testAdoption('Files'),
        name: 'Files',
        command: 'read',
        arguments: '{}',
      },
      relation: 'foreground' as const,
      asking: true,
      signal: new AbortController().signal,
    })
    expect(await nested.admit(ask(stranger))).toMatchObject({ kind: 'denied' })
    refuseNext('submit')
    expect(await nested.admit(ask(w.agentAccess))).toEqual({
      kind: 'denied',
      reason: 'the caller may not ask for this execution',
    })
    release()
  })
})
