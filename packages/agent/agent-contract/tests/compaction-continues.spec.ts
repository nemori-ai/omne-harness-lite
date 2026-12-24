import { describe, expect, it } from 'vitest'
import { compactionHeadValue, decodeCompactionEntry, decodeCompactionHead } from '../src/index.ts'
import { sampleCompactionInput } from '../src/testing.ts'

const CALL = 'mcall_0123456789abcdef0123456789abcdef01234567_1'

function roundTrip(input: unknown) {
  return decodeCompactionHead(headOf(input))
}

describe('the call a compaction input continues', () => {
  it('is kept with the change the main loop declared', () => {
    const continues = { call: CALL, change: 'tool-set' }
    expect(roundTrip({ ...sampleCompactionInput(), continues })).toMatchObject({
      ok: { continues },
    })
  })

  it('is absent from an input that continues no call', () => {
    const decoded = roundTrip(sampleCompactionInput())
    if (!('ok' in decoded)) throw new Error(JSON.stringify(decoded.failure))
    expect(decoded.ok).not.toHaveProperty('continues')
  })

  it.each([
    ['a change off the vocabulary', { call: CALL, change: 'weather' }],
    ['a call that is no call id', { call: 'call-1', change: 'none' }],
    ['a member nobody declared', { call: CALL, change: 'none', extra: 1 }],
    ['no change', { call: CALL }],
  ])('refuses %s', (_case, continues) => {
    const head = { ...headOf(sampleCompactionInput()), continues }
    expect(decodeCompactionHead(head)).toMatchObject({ failure: {} })
  })
})

describe('an input kept apart from the entries of its history', () => {
  it('takes no entry in its head, and gives each entry back with its messages', () => {
    const { history } = sampleCompactionInput()
    const head = headOf(sampleCompactionInput())
    expect(head).toMatchObject({ history: { entries: [] } })
    const whole = { ...head, history: { ...history } }
    expect(decodeCompactionHead(whole)).toMatchObject({ failure: {} })
    const { message, represented, ...said } = history.entries[0]!
    expect(decodeCompactionEntry(said, message, represented)).toEqual({ ok: history.entries[0] })
    const sent = decodeCompactionEntry({ ...said, delivered: true }, message, represented)
    expect(sent).toMatchObject({ ok: { delivered: true } })
    for (const extra of [{ delivered: false }, { sequence: 'x' }, { ref: '' }, { more: 1 }])
      expect(decodeCompactionEntry({ ...said, ...extra }, message, represented)).toMatchObject({
        failure: {},
      })
  })
})

function headOf(input: unknown): Record<string, unknown> {
  const head = compactionHeadValue(input as never)
  if ('failure' in head) throw new Error(JSON.stringify(head.failure))
  return JSON.parse(JSON.stringify(head.ok)) as Record<string, unknown>
}
