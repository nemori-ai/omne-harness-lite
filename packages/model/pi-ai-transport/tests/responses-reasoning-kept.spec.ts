import { describe, expect, it } from 'vitest'
import { readItems } from '../src/responses/reasoning.ts'

const payloadOf = (ids: readonly string[]) =>
  JSON.stringify(ids.map(id => ({ type: 'message', id, parts: 1, phase: null })))

describe('the items of a reasoning payload, read once', () => {
  it.each([[['m1']], [['m1', 'm2', 'm3']], [['msg_a', 'msg_b']]])(
    'gives the same items for the same payload, frozen, and the answer a fresh read gives: %j',
    ids => {
      const payload = payloadOf(ids)
      const first = readItems(payload)
      const again = readItems(payloadOf(ids))
      expect(again).toBe(first)
      expect(first).toEqual(ids.map(id => ({ type: 'message', id, parts: 1, phase: null })))
      expect(Object.isFrozen(first)).toBe(true)
      expect(Object.isFrozen(first?.[0])).toBe(true)
    },
  )

  it('answers null for a payload it cannot read, the second time too', () => {
    expect(readItems('not json')).toBeNull()
    expect(readItems('not json')).toBeNull()
    expect(readItems('[]')).toBeNull()
  })
})
