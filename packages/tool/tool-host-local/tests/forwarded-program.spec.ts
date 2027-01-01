import { describe, expect, it } from 'vitest'
import type { CallRecord } from '@omne-harness/tool'
import type { ConsumerRef } from '@omne-harness/tool-contract'
import { decodeToolRevision } from '@omne-harness/tool-contract/provider'
import { createLocalInvocationSource } from '@omne-harness/tool-host-local'
import { OWNER_ENDED } from '../src/source-parent.ts'
import { evidence, startOf } from './coordinator-values.ts'
import { forwardingFixture, ok } from './forwarding-values.ts'

const RUNNING = {
  phase: 'running',
  wait: { kind: 'none' },
  relation: 'foreground',
} as const

/** A program that `Tools` called for an action of the agent: the call that runs it is started, and both are kept. */
async function world() {
  const f = await forwardingFixture({ programs: true })
  const mayAsk = (consumer: ConsumerRef) => consumer.owner === f.parent.request.consumer.owner
  const source = createLocalInvocationSource({
    ...f.input,
    authority: {
      ...f.input.authority,
      qualify: async input =>
        mayAsk(input.consumer)
          ? f.input.authority.qualify()
          : { kind: 'denied', reason: 'not-an-agent-action-consumer' },
    },
    programs: { authority: () => f.authority, isParent: () => true, children: () => undefined },
  })
  const keep = async (call: CallRecord) => {
    const domain = { kind: 'call', tenant: f.parent.tenant, call: call.call } as const
    const read = await f.memory.read(domain)
    if (read.kind !== 'complete') throw new Error('read')
    const revision = ok(decodeToolRevision(String(Number(read.revision) + 1)))
    const write = { kind: 'put', record: { kind: 'call', call } } as const
    const saved = await f.memory.commit({
      domain,
      expected: read.revision,
      revision,
      writes: [write],
    })
    if (saved.kind !== 'committed') throw new Error(saved.kind)
  }
  const {
    result: _,
    terminal: __,
    ...state
  } = f.call.state as Extract<CallRecord['state'], { phase: 'settled' }>
  const waiting = { ...f.call, state: { ...state, ...RUNNING } } as CallRecord
  await keep(waiting)
  const bound = await source.forwarding.resolve({
    ...f.parent,
    intent: f.intent,
    target: f.target,
  })
  if (bound.kind !== 'bound') throw new Error(JSON.stringify(bound))
  const program = {
    principal: f.parent.principal,
    tenant: f.parent.tenant,
    call: bound.call,
    start: startOf(bound.call),
    request: bound.request,
  }
  const permit = ok(await f.authority.prepare(program))
  await keep({
    ...waiting,
    call: bound.call,
    admission: bound.admission,
    request: bound.request,
    start: program.start,
    state: { ...waiting.state, call: bound.call },
  } as CallRecord)
  ok(await f.authority.consume({ ...program, permit, executorReceipt: evidence('program') }))
  const ordinal = (at: number) => ({ ...program, ordinal: at, target: f.target })
  return { ...f, source, program, ordinal, settle: () => keep(f.call) }
}

describe('a program that Tools called', () => {
  it('acts as the action that called Tools, found in what was kept of both calls', async () => {
    const w = await world()
    expect(await w.source.programs.ownerOf(w.program)).toEqual({
      ok: { kind: 'waits', consumer: w.parent.request.consumer },
    })
    expect(await w.source.programs.ownerOf(w.parent)).toEqual({
      ok: { kind: 'waits', consumer: w.parent.request.consumer },
    })
    const [first, second, again] = await Promise.all(
      [1, 2, 1].map(at => w.source.programs.prepare(w.ordinal(at))),
    )
    expect(first).toMatchObject({ kind: 'prepared' })
    expect(again).toEqual(first)
    expect(second?.kind === 'prepared' && second.child).not.toBe(
      first?.kind === 'prepared' && first.child,
    )
  })

  it('begins nothing more once that Tools call has answered, or its records are gone, and says why', async () => {
    const settled = await world()
    await settled.settle()
    const gone = await world()
    gone.deleteParent()
    for (const w of [settled, gone]) {
      expect(await w.source.programs.ownerOf(w.program)).toEqual({ ok: { kind: 'ended' } })
      expect(await w.source.programs.prepare(w.ordinal(1))).toMatchObject({
        kind: 'rejected',
        failure: { kind: 'unsupported', reason: OWNER_ENDED },
      })
    }
  })

  it('is nobody’s for another principal, another tenant’s call, a call never forwarded, or other arguments', async () => {
    const w = await world()
    const { program } = w
    const other = '{"path":"b.txt"}'
    const consumer = { ...program.request.consumer, work: 'call-never-forwarded' }
    for (const asked of [
      { ...program, principal: 'mallory' },
      { ...program, call: w.parent.call },
      { ...program, request: { ...program.request, consumer } },
      {
        ...program,
        request: {
          ...program.request,
          arguments: { original: other, effective: other, complete: true },
        },
      },
    ])
      expect(await w.source.programs.ownerOf(asked)).toMatchObject({ failure: { kind: 'denied' } })
    w.revoke()
    expect(await w.source.programs.ownerOf(program)).toMatchObject({ failure: { kind: 'denied' } })
  })

  it('is not decided while what was kept cannot be read', async () => {
    const w = await world()
    w.blind('record', 0)
    expect(await w.source.programs.ownerOf(w.program)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    w.blind('read', 0)
    expect(await w.source.programs.ownerOf(w.program)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })
})
