import { describe, expect, it } from 'vitest'
import { decodeDispatchId, type Termination } from '@omne-harness/model-contract'
import type { CallAccountReport, TransportFact } from '@omne-harness/model-contract/provider'
import { createMemoryModelCommands } from '@omne-harness/model/testing'
import { fixture, instance, op, proof, unbox } from './memory-fixture.ts'

const LOST: Termination = {
  kind: 'failed',
  fault: { cause: 'stream-lost', diagnostic: 'socket closed', upstreamStatus: null },
}
const FACTS: TransportFact[] = [
  { kind: 'response', request: 'gen-17950-abc' },
  { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
  { kind: 'block-delta', index: '0', delta: 'half' },
  { kind: 'ended', termination: LOST },
]
const COST: CallAccountReport = {
  usage: [],
  cost: [{ state: 'known', lexeme: '0.0000916', unit: 'openrouter-credit', source: 'billable' }],
  trimmed: { state: 'unknown', unit: 'token' },
  place: 'openrouter/OpenAI',
  duration: { state: 'unknown' },
  revision: '1',
}

type Sent = Readonly<{ method: string; operation: string; again: () => Promise<unknown> }>

async function atRest() {
  const f = fixture()
  const { commands } = createMemoryModelCommands(f.options)
  const sent: Sent[] = []
  const send = async <T>(
    method: string,
    operation: string,
    again: () => Promise<{ ok: T } | { failure: unknown }>,
  ): Promise<T> => {
    sent.push({ method, operation, again })
    return unbox(await again())
  }
  const admission = await send('admit', f.admit.operation, () => commands.admit(f.admit))
  const claim = {
    ...f.admit,
    operation: op('claim'),
    instance: instance(),
    continuity: proof(f.admit.call),
  }
  const execution = await send('claim', claim.operation, () => commands.claim(claim))
  let serial = 0
  const next = async (name: string) => ({
    ...execution,
    operation: op(`${name}-${++serial}`),
    expected: unbox(await commands.loadRecovery(f.admit)).state.revision,
  })
  const dispatch = unbox(decodeDispatchId('mdisp_one'))
  const prepare = {
    ...(await next('prepare')),
    dispatch,
    supplier: f.admit.request.suppliers[0],
    policyDecision: null,
  }
  await send('prepareDispatch', prepare.operation, () => commands.prepareDispatch(prepare))
  const material = {
    ...(await next('material')),
    dispatch,
    receipt: {
      supplier: f.admit.request.suppliers[0].adoption,
      representation: f.admit.request.representation,
      payloadDigest: 'a'.repeat(64),
    },
    window: 'w-1',
  }
  await send('recordMaterialization', material.operation, () =>
    commands.recordMaterialization(material),
  )
  const started = { ...(await next('send')), dispatch, state: 'started' as const }
  await send('recordSend', started.operation, () => commands.recordSend(started))
  const kept = { ...(await next('preserve')), dispatch, window: 'w-1', facts: FACTS }
  await send('preserve', kept.operation, () => commands.preserve(kept))
  const settle = { ...(await next('settle')), termination: LOST }
  const settlement = await send('settle', settle.operation, () => commands.settle(settle))
  const handoff = {
    ...f.admit,
    operation: op('ack'),
    result: settlement.version,
    evidence: {
      kind: 'processed' as const,
      completion: proof(`${f.admit.call}/${settlement.version}`, 'consumer'),
    },
  }
  await send('handoff', handoff.operation, () => commands.handoff(handoff))
  const late = {
    ...f.admit,
    dispatch,
    operation: op('late'),
    source: proof(`${f.admit.call}/${dispatch}`, 'supplier'),
    fact: { kind: 'account' as const, event: 'cost-lookup', value: COST },
  }
  await send('recordLateFact', late.operation, () => commands.recordLateFact(late))
  const held = { ...execution, operation: op('cleanup-held') }
  await send('advanceCleanup', held.operation, () => commands.advanceCleanup(held))
  const confirm = {
    ...f.admit,
    operation: op('confirm'),
    dispatch,
    revision: '1',
    closure: { kind: 'saved' as const, receipt: proof('saved', 'consumer') },
  }
  await send('confirmAccount', confirm.operation, () => commands.confirmAccount(confirm))
  const released = { ...execution, operation: op('cleanup-released') }
  const custody = await send('advanceCleanup', released.operation, () =>
    commands.advanceCleanup(released),
  )
  expect(custody).toMatchObject({ kind: 'acknowledged', cleanup: 'released' })
  const committed = async (operation: string) =>
    unbox(await commands.query({ ...f.admit, operation: op(operation.replace(/^mop_/, '')) })).kind
  const facts = async () => {
    const found = unbox(await commands.recall({ ...f.admit, admission: f.admit.operation }))
    if (found.kind !== 'found') throw new Error('the call is not found')
    const { revision: _revision, ...state } = found.state
    return {
      state,
      dispatches: unbox(await commands.dispatches(f.admit)),
      pending: unbox(await commands.scanPending({ ...f.admit, after: null, limit: 2 })).calls,
    }
  }
  return { f, commands, sent, admission, committed, facts, last: released.operation }
}

describe('the bindings of a call with no work left', () => {
  it('keeps the binding of the operation that brought the call to rest and of no earlier one', async () => {
    const s = await atRest()
    expect((await s.facts()).pending).toEqual([])
    const kinds = await Promise.all(s.sent.map(each => s.committed(each.operation)))
    expect(kinds).toEqual(
      s.sent.map(each => (each.operation === s.last ? 'committed' : 'not-committed')),
    )
  })

  it('recognises the same admission by the record of the call once its binding is gone', async () => {
    const s = await atRest()
    expect(await s.commands.admit(s.f.admit)).toEqual({ ok: { ...s.admission, recovered: true } })
    expect(
      await s.commands.admit({ ...s.f.admit, consumer: { ...s.f.admit.consumer, work: 'other' } }),
    ).toMatchObject({ failure: { kind: 'conflict' } })
    expect(await s.commands.admit({ ...s.f.admit, operation: op('another') })).toMatchObject({
      failure: { kind: 'conflict' },
    })
  })

  it('answers every earlier operation sent again from the state of the call, and no fact of the call changes', async () => {
    const s = await atRest()
    const before = await s.facts()
    for (const each of s.sent) {
      const answer = (await each.again()) as Record<string, unknown>
      expect('ok' in answer || 'failure' in answer, each.method).toBe(true)
      expect(await s.facts(), `after ${each.method} ${each.operation}`).toEqual(before)
    }
  })
})
