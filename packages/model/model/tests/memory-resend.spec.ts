import { describe, expect, it } from 'vitest'
import { decodeDispatchId, type ModelFault, type RetryDecision } from '@omne-harness/model-contract'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import type { MessageId } from '@omne-harness/message'
import { digest } from '../src/testing/value.ts'
import { proof, unbox } from './memory-fixture.ts'
import { running } from './memory-dispatch.spec.ts'

const refused: ModelFault = {
  cause: 'replay-rejected',
  replayCarried: true,
  diagnostic: 'replay-signature',
  upstreamStatus: '400',
}
const offline: ModelFault = {
  cause: 'upstream-unavailable',
  diagnostic: 'offline',
  upstreamStatus: '503',
}
const next = unbox(decodeDispatchId('mdisp_two'))
const REFUSED = 'msg_rrrrrrrrrrrrrrrrrrrrrr' as MessageId

async function positioned(fault: ModelFault, told: readonly MessageId[] = [REFUSED]) {
  const f = await running()
  unbox(
    await f.commands.openReceiveWindow({ ...(await f.write()), dispatch: f.dispatch, window: 'w' }),
  )
  const named: readonly TransportFact[] =
    fault.cause === 'replay-rejected' && told.length > 0
      ? [{ kind: 'replay-not-accepted', messages: told }]
      : []
  const facts: readonly TransportFact[] = [
    ...named,
    { kind: 'ended', termination: { kind: 'failed', fault } },
  ]
  f.completeWindows.add(`${f.admit.call}/w/${digest(facts)}`)
  unbox(
    await f.commands.preserve({ ...(await f.write()), dispatch: f.dispatch, window: 'w', facts }),
  )
  const position = unbox(
    await f.commands.prepareRetry({ ...(await f.write()), dispatch: f.dispatch }),
  )
  const decide = async (decision: RetryDecision) =>
    f.commands.decideRetry({
      ...(await f.write()),
      position,
      decision,
      source: proof(position.operation, 'retry'),
    })
  const prepare = async (policyDecision: ReturnType<typeof proof> | null) =>
    f.commands.prepareDispatch({
      ...(await f.write()),
      dispatch: next,
      supplier: f.admit.request.suppliers[0],
      policyDecision,
    })
  const resend: RetryDecision = {
    kind: 'resend-unaccepted',
    supplier: f.admit.request.suppliers[0],
  }
  return { ...f, decide, prepare, resend }
}

describe('the record of a dispatch, about content and reasoning state', () => {
  it('a first dispatch starts with no content proven and leaves reasoning state to the projection', async () => {
    const f = await running()
    const [record] = unbox(await f.commands.dispatches(f.admit))
    expect(record?.firstContent).toBe('none-proven')
    expect(Object.hasOwn(record ?? {}, 'unaccepted')).toBe(false)
    expect(Object.hasOwn(record ?? {}, 'replayResend')).toBe(false)
    expect(unbox(await f.commands.loadRecovery(f.admit)).state).toMatchObject({
      phase: 'running',
      firstContent: 'none-proven',
    })
  })
})

describe('a decision to send again after a refusal of reasoning state, in the store', () => {
  it('is kept after a refusal of the reasoning state, and the next dispatch is the resend', async () => {
    const f = await positioned(refused)
    unbox(await f.decide(f.resend))
    const kept = unbox(await f.commands.loadRecovery(f.admit))
    expect(kept.retry).toEqual(f.resend)
    unbox(await f.prepare(kept.retrySource ?? null))
    const records = unbox(await f.commands.dispatches(f.admit))
    expect(
      records.map(record => [record.notAccepted, record.replayResend, record.unaccepted]),
    ).toEqual([
      [[REFUSED], undefined, undefined],
      [undefined, true, [REFUSED]],
    ])
  })

  it.each([
    ['after a failure that refused no reasoning state', offline, {}],
    ['to a supplier other than the one that refused it', refused, { model: 'another-model' }],
  ] as const)('is refused %s', async (_name, fault, supplier) => {
    const f = await positioned(fault)
    const decision = { ...f.resend, supplier: { ...f.resend.supplier, ...supplier } }
    expect(await f.decide(decision)).toEqual({
      failure: { kind: 'invalid', field: 'decision', reason: 'replay-resend' },
    })
  })

  it('is refused after a refusal that named no reasoning state the call does not already leave out', async () => {
    const f = await positioned(refused, [])
    expect(await f.decide(f.resend)).toEqual({
      failure: { kind: 'invalid', field: 'decision', reason: 'replay-resend' },
    })
  })

  it('a next dispatch without a decision is refused', async () => {
    const f = await positioned(refused)
    expect(await f.prepare(null)).toEqual({
      failure: { kind: 'invalid', field: 'policyDecision', reason: 'not-decided' },
    })
  })
})

describe('the messages a dispatch is told its receiver does not accept', () => {
  const OTHER = 'msg_oooooooooooooooooooooo' as MessageId
  const THIRD = 'msg_tttttttttttttttttttttt' as MessageId
  async function told(...batches: readonly (readonly unknown[])[]) {
    const f = await running()
    const outcomes: unknown[] = []
    for (const [at, messages] of batches.entries()) {
      const window = `w${String(at)}`
      unbox(
        await f.commands.openReceiveWindow({ ...(await f.write()), dispatch: f.dispatch, window }),
      )
      outcomes.push(
        await f.commands.preserve({
          ...(await f.write()),
          dispatch: f.dispatch,
          window,
          facts: [{ kind: 'replay-not-accepted', messages }] as never,
        }),
      )
    }
    const [record] = unbox(await f.commands.dispatches(f.admit))
    return { outcomes, notAccepted: record?.notAccepted }
  }

  it('are kept once each, in the order they were first told', async () => {
    const { notAccepted } = await told([REFUSED, OTHER], [OTHER, THIRD])
    expect(notAccepted).toEqual([REFUSED, OTHER, THIRD])
  })

  it.each([
    ['none', []],
    ['one that is no message id', [REFUSED, 'not-a-message-id']],
    ['one that is no text', [REFUSED, 7]],
  ])('are refused when they name %s, and nothing is kept', async (_name, messages) => {
    const { outcomes, notAccepted } = await told(messages)
    expect(outcomes).toEqual([
      { failure: { kind: 'invalid', field: 'replay-not-accepted', reason: 'messages' } },
    ])
    expect(notAccepted).toBeUndefined()
  })
})
