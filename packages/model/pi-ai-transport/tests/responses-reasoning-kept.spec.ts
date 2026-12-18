import { describe, expect, it } from 'vitest'
import { readItems } from '../src/responses/reasoning.ts'
import { blockId, jsonTree } from './support/json-tree.ts'

const payloadOf = (ids: readonly string[]) =>
  jsonTree(JSON.stringify(ids.map(id => ({ type: 'message', id, parts: 1, phase: null }))))

describe('the items of a reasoning residue, read once', () => {
  it.each([[['m1']], [['m1', 'm2', 'm3']], [['msg_a', 'msg_b']]])(
    'gives the same frozen items for the same residue and paired thinking, and what a fresh read gives: %j',
    ids => {
      const payload = payloadOf(ids)
      const first = readItems(payload, [])
      expect(readItems(payload, [])).toBe(first)
      expect(readItems(payloadOf(ids), [])).toEqual(first)
      expect(first).toEqual(ids.map(id => ({ type: 'message', id, parts: 1, phase: null })))
      expect(Object.isFrozen(first)).toBe(true)
      expect(Object.isFrozen(first?.[0])).toBe(true)
    },
  )

  it('reads the same residue again when its paired thinking is another', () => {
    const payload = jsonTree(
      '[{"item":{"id":"rs","summary":[{"text":{"block":"k1","start":0,"end":3},"type":"summary_text"}],"type":"reasoning"},"type":"reasoning"}]',
    )
    const text = (items: ReturnType<typeof readItems>) =>
      JSON.stringify(items?.[0]?.type === 'reasoning' ? items[0].item : null)
    expect(text(readItems(payload, [{ id: blockId('k1'), text: 'one' }]))).toContain('"one"')
    expect(text(readItems(payload, [{ id: blockId('k1'), text: 'two' }]))).toContain('"two"')
    expect(readItems(payload, [])).toBeNull()
  })

  it('answers null for a residue it cannot read, the second time too', () => {
    const payload = jsonTree('"not a list"')
    expect(readItems(payload, [])).toBeNull()
    expect(readItems(payload, [])).toBeNull()
    expect(readItems(jsonTree('[]'), [])).toBeNull()
  })
})
