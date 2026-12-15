import { describe, expect, it } from 'vitest'
import type { MessageId } from '@omne-harness/message'
import type { DispatchRecord, Supplier } from '@omne-harness/model-contract'
import { beginDispatch, unacceptedOf } from '../src/commands/attempts.ts'
import type { CallDocument } from '../src/commands/types.ts'
import { request } from './memory-fixture.ts'

const A = 'msg_aaaaaaaaaaaaaaaaaaaaaa' as MessageId
const B = 'msg_bbbbbbbbbbbbbbbbbbbbbb' as MessageId
const C = 'msg_cccccccccccccccccccccc' as MessageId
const [first] = request.suppliers
const other: Supplier = { ...first, adoption: { ...first.adoption, name: 'test/other' } }

const record = (supplier: Supplier, over: Partial<DispatchRecord> = {}) => ({
  record: { supplier, ...over } as DispatchRecord,
})
const call = (
  dispatches: readonly ReturnType<typeof record>[],
  basis?: Readonly<{ supplier: Supplier; unaccepted?: readonly MessageId[] }>,
): CallDocument =>
  ({
    request: {
      ...request,
      ...(basis === undefined
        ? {}
        : {
            chain: {
              followUp: 'expected',
              change: 'none',
              continues: 'mcall_previous',
              basis: {
                kind: 'known',
                supplier: basis.supplier.adoption,
                ...(basis.unaccepted === undefined ? {} : { unaccepted: basis.unaccepted }),
              },
            },
          }),
    },
    dispatches,
  }) as unknown as CallDocument

describe('what a dispatch leaves out because the receiver does not accept it on this chain (C4)', () => {
  it('is, for the first dispatch of a call, what the call it continues ended with, sent to the same receiver', () => {
    expect(unacceptedOf(call([], { supplier: first, unaccepted: [A] }), first)).toEqual([A])
    expect(unacceptedOf(call([], { supplier: first }), first)).toEqual([])
    expect(unacceptedOf(call([]), first)).toEqual([])
  })

  it('starts empty for another receiver: that is another chain', () => {
    expect(unacceptedOf(call([], { supplier: first, unaccepted: [A] }), other)).toEqual([])
    const before = record(first, { unaccepted: [A], notAccepted: [B] })
    expect(unacceptedOf(call([before], { supplier: first, unaccepted: [A] }), other)).toEqual([])
  })

  it('is what the last dispatch to the same receiver left out and was told it does not accept', () => {
    const before = record(first, { unaccepted: [A], notAccepted: [B, A] })
    expect(unacceptedOf(call([before], { supplier: first, unaccepted: [C] }), first)).toEqual([
      A,
      B,
    ])
    const elsewhere = record(other, { notAccepted: [C] })
    expect(unacceptedOf(call([before, elsewhere]), first)).toEqual([A, B])
  })

  it('is, for a keep-alive, only what the dispatch it sends again left out', () => {
    const before = record(first, { unaccepted: [A], notAccepted: [B] })
    expect(unacceptedOf(call([before]), first, true)).toEqual([A])
    const kept = record(first, { keepAlive: true, unaccepted: [A] })
    expect(unacceptedOf(call([before, kept]), first)).toEqual([A, B])
  })
})

describe('what a dispatch of a call with no conversation leaves out', () => {
  it('is nothing: only a conversation carries reasoning state', () => {
    const left = [record(first, { unaccepted: [A] })]
    expect(unacceptedOf({ request: { kind: 'image' }, dispatches: left } as never, first)).toEqual(
      [],
    )
    expect(unacceptedOf({ dispatches: left } as never, first)).toEqual([])
  })
})

describe('the record a dispatch begins with', () => {
  const plan = { dispatch: 'mdisp_next', supplier: first, operation: 'mop_next' } as never
  const resending = (): CallDocument =>
    ({
      ...call([record(first, { unaccepted: [A], notAccepted: [B] })]),
      retry: { kind: 'resend-unaccepted', supplier: first },
      state: {},
    }) as unknown as CallDocument

  it('is marked as the resend after a refusal, and leaves out what the refused one was told', () => {
    const resend = resending()
    beginDispatch(resend, plan, null)
    expect(resend.dispatches.at(-1)?.record).toMatchObject({
      replayResend: true,
      unaccepted: [A, B],
    })
  })

  it('is not the resend for a keep-alive sent while the resend is decided', () => {
    const kept = resending()
    beginDispatch(kept, plan, null, true)
    const begun = kept.dispatches.at(-1)?.record
    expect(begun).not.toHaveProperty('replayResend')
    expect(begun).toMatchObject({ keepAlive: true, unaccepted: [A] })
  })
})
