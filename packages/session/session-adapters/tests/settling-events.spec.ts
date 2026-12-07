import { describe, expect, it } from 'vitest'
import type { LoopRecordEntry } from '@omne-harness/agent-contract'
import { settlingEvents } from '../src/testing/journal-loop.ts'

const fed: LoopRecordEntry = {
  kind: 'fed',
  call: 2,
  answer: { kind: 'inline', value: { ok: false } },
}
const stopping: LoopRecordEntry = { kind: 'stopping', call: 4, action: 'action-4' as never }
const withdrawn = {
  kind: 'call-recorded',
  call: 4,
  node: 'hold',
  request: { name: 'Shell' },
  answer: { kind: 'withdrawn' },
} as const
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

  it('the record of a call it withdraws, written with the cause of the stop (C308)', () => {
    expect(settlingEvents({ append: [stopping], events: [withdrawn] })).toBe(true)
    expect(settlingEvents({ append: [stopping], events: [record(2)] })).toBe(false)
    expect(settlingEvents({ append: [], events: [withdrawn] })).toBe(false)
    const custody = { kind: 'custody', call: 4, action: null, why: 'cancel' } as LoopRecordEntry
    expect(settlingEvents({ append: [custody], events: [withdrawn] })).toBe(false)
  })

  it('not the record of an answer it does not land, nor anything that moves the loop on', () => {
    expect(settlingEvents({ append: [fed], events: [record(3)] })).toBe(false)
    expect(settlingEvents({ append: [], events: [record(2)] })).toBe(false)
    const message = { kind: 'message', message: {}, source: {} } as never
    expect(settlingEvents({ append: [fed], events: [message] })).toBe(false)
  })
})
