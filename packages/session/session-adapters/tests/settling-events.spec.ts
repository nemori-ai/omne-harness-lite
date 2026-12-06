import { describe, expect, it } from 'vitest'
import type { LoopRecordEntry } from '@omne-harness/agent-contract'
import { settlingEvents } from '../src/testing/journal-loop.ts'

const fed: LoopRecordEntry = {
  kind: 'fed',
  call: 2,
  answer: { kind: 'inline', value: { ok: false } },
}
const record = (call: number) =>
  ({
    kind: 'call-recorded',
    call,
    node: 'read',
    request: { name: 'read_file' },
    answer: { kind: 'inline', value: { ok: false } },
  }) as const

describe('what a commit that settles a cancel may tell (Agent SPEC「取消与责任」)', () => {
  it('what it waits for, and the record of an answer it lands', () => {
    expect(settlingEvents({ append: [fed], events: [record(2)] })).toBe(true)
    expect(settlingEvents({ append: [], events: [{ kind: 'waiting', waits: [] }] })).toBe(true)
    expect(settlingEvents({ append: [fed], events: [] })).toBe(true)
  })

  it('not the record of an answer it does not land, nor anything that moves the loop on', () => {
    expect(settlingEvents({ append: [fed], events: [record(3)] })).toBe(false)
    expect(settlingEvents({ append: [], events: [record(2)] })).toBe(false)
    const message = { kind: 'message', message: {}, source: {} } as never
    expect(settlingEvents({ append: [fed], events: [message] })).toBe(false)
  })
})
