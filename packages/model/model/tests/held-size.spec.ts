import { describe, expect, it } from 'vitest'
import type { DispatchRecord, Supplier } from '@omne-harness/model-contract'
import { beginDispatch, countsAsTry, heldTo } from '../src/commands/attempts.ts'
import type { CallDocument } from '../src/commands/types.ts'
import { refusedBytes } from '../src/refused-size.ts'
import { request } from './memory-fixture.ts'

const [first] = request.suppliers
const other: Supplier = { ...first, adoption: { ...first.adoption, name: 'test/other' } }
const sent = (supplier: Supplier, over: Partial<DispatchRecord> = {}) => ({
  record: { supplier, ...over } as DispatchRecord,
})

function call(
  over: Readonly<{
    dispatches?: readonly ReturnType<typeof sent>[]
    retry?: object
    change?: string
    requestBytes?: string
  }>,
): CallDocument {
  const { requestBytes } = over
  const basis = { kind: 'known', supplier: first.adoption, requestBytes }
  return {
    request: {
      ...request,
      chain: { followUp: 'expected', change: over.change ?? 'none', continues: 'mcall_p', basis },
    },
    dispatches: over.dispatches ?? [],
    retry: over.retry ?? null,
    state: {},
  } as unknown as CallDocument
}

describe('the size a dispatch is held to', () => {
  it('is none until an upstream refused a larger request', () => {
    expect(heldTo(call({}), first)).toBeUndefined()
  })

  it('goes on along the chain, to the same receiver only', () => {
    expect(heldTo(call({ requestBytes: '9000' }), first)).toBe('9000')
    expect(heldTo(call({ requestBytes: '9000' }), other)).toBeUndefined()
  })

  it('ends at a compaction: the history starts anew under the configured limit', () => {
    expect(heldTo(call({ requestBytes: '9000', change: 'compaction' }), first)).toBeUndefined()
  })

  it('is what the policy just said, then what the call went out with', () => {
    const retry = { kind: 'resend-smaller', supplier: first, requestBytes: '4000' }
    expect(heldTo(call({ requestBytes: '9000', retry }), first)).toBe('4000')
    const dispatches = [sent(first, { requestBytes: '4000' })]
    expect(heldTo(call({ requestBytes: '9000', dispatches }), first)).toBe('4000')
  })

  it('is on the record of the resend, which takes no place of the ordinary tries', () => {
    const resend = call({
      retry: { kind: 'resend-smaller', supplier: first, requestBytes: '4000' },
      dispatches: [sent(first)],
    })
    beginDispatch(
      resend,
      { dispatch: 'mdisp_next', supplier: first, operation: 'mop_next' } as never,
      null,
    )
    const record = resend.dispatches.at(-1)!.record
    expect(record).toMatchObject({ requestBytes: '4000', sizeResend: true })
    expect(countsAsTry(record)).toBe(false)
  })
})

describe('whether a failure is a refusal of the size by the upstream', () => {
  const fault = {
    cause: 'input-over-limit',
    diagnostic: 'http-413',
    upstreamStatus: '413',
    reported: { metric: 'request-bytes', limit: null, actual: '9000' },
  } as const

  it('gives the bytes it refused', () => {
    expect(refusedBytes(fault)).toBe(9000)
  })

  it.each([
    ['found on this side, before it went', { ...fault, upstreamStatus: null }],
    ['of tokens', { ...fault, reported: { ...fault.reported, metric: 'input-tokens' as const } }],
    ['of a size nobody measured', { ...fault, reported: { ...fault.reported, actual: null } }],
    [
      'another failure',
      { cause: 'input-rejected', diagnostic: 'd', upstreamStatus: '400' } as const,
    ],
  ])('is not one %s', (_name, other) => {
    expect(refusedBytes(other)).toBeNull()
  })
})
