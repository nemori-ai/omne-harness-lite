import { describe, expect, it } from 'vitest'
import { noticeIsNewer, type CommitNotice } from '../src/types.ts'

const domain = {
  scope: { kind: 'tenant', tenant: 'tenant-a' },
  transactionDomain: 'domain-a',
} as const
const notice = (seq: number): CommitNotice => ({ domain, generation: 1, seq })

describe('merging the commit notices of one domain by seq', () => {
  it('takes a notice newer than the last one it merged', () => {
    expect(noticeIsNewer(1, notice(2))).toBe(true)
    expect(noticeIsNewer(0, notice(1))).toBe(true)
  })

  it('drops a notice as old as the last one it merged, or older', () => {
    expect(noticeIsNewer(2, notice(2))).toBe(false)
    expect(noticeIsNewer(2, notice(1))).toBe(false)
  })

  it('drops a resubscription: it resets the last seq and names no domain', () => {
    expect(noticeIsNewer(0, { kind: 'resubscribed' })).toBe(false)
  })
})
