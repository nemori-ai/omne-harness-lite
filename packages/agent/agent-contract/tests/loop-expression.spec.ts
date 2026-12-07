import { describe, expect, it } from 'vitest'
import { checkLoopExpression, evaluateLoopExpression } from '@omne-harness/agent-contract'

describe('checking a loop expression against the names its place can read', () => {
  it('accepts an expression that reads only readable names', () => {
    expect(
      checkLoopExpression("size(answer.actions) > 0 && progression == 'continue'", [
        'answer',
        'progression',
      ]),
    ).toBeNull()
  })

  it('binds the variable of a comprehension without it being readable outside', () => {
    expect(checkLoopExpression("outcomes.exists(o, o.kind != 'denied')", ['outcomes'])).toBeNull()
  })

  it('says which name is not readable there', () => {
    expect(checkLoopExpression('size(reply.actions) > 0', ['answer'])).toContain('reply')
  })

  it('says an expression it cannot read is not one', () => {
    expect(checkLoopExpression('size(', ['answer'])).not.toBeNull()
  })
})

describe('json: any data written as text (C207)', () => {
  it('writes an object, a list and what is nested in them as JSON text, integers as integers', () => {
    const data = { item: { name: 'a', sizes: [1, 2.5], kept: true, none: null } }
    expect(evaluateLoopExpression('json(item)', data)).toEqual({
      ok: '{"name":"a","sizes":[1,2.5],"kept":true,"none":null}',
    })
    expect(evaluateLoopExpression('json(item.sizes)', data)).toEqual({ ok: '[1,2.5]' })
    expect(evaluateLoopExpression("json({'made': [item.name, 3]})", data)).toEqual({
      ok: '{"made":["a",3]}',
    })
    expect(evaluateLoopExpression("'given: ' + json(item.kept)", data)).toEqual({
      ok: 'given: true',
    })
  })

  it('is a function the check knows, and no other name is', () => {
    expect(checkLoopExpression('json(answer.data)', ['answer'])).toBeNull()
    expect(checkLoopExpression('yaml(answer.data)', ['answer'])).not.toBeNull()
    expect(checkLoopExpression('json(reply)', ['answer'])).toContain('reply')
  })
})

describe('evaluating a loop expression', () => {
  it('answers JSON data: integers go in and come out as numbers', () => {
    expect(evaluateLoopExpression('size(items) + 1', { items: [1, 2] })).toEqual({ ok: 3 })
    expect(evaluateLoopExpression('items[0] * 2', { items: [21] })).toEqual({ ok: 42 })
  })

  it('builds lists and objects from the data it read', () => {
    expect(
      evaluateLoopExpression("{'outcomes': outcomes.map(o, {'id': o.id, 'kind': o.kind})}", {
        outcomes: [{ id: 'a', kind: 'result', text: 'long' }],
      }),
    ).toEqual({ ok: { outcomes: [{ id: 'a', kind: 'result' }] } })
  })

  it('reads null, booleans, text and fractions as they are', () => {
    expect(evaluateLoopExpression('veto == null', { veto: null })).toEqual({ ok: true })
    expect(evaluateLoopExpression('ratio', { ratio: 0.5 })).toEqual({ ok: 0.5 })
    expect(evaluateLoopExpression("text + '!'", { text: 'done' })).toEqual({ ok: 'done!' })
  })

  it('fails with the reason when it reads a key that is not there', () => {
    const answer = evaluateLoopExpression('answer.missing.deeper', { answer: {} })
    expect('failure' in answer && answer.failure.length > 0).toBe(true)
  })

  it('fails with the reason when the types do not fit', () => {
    const answer = evaluateLoopExpression("size(answer) + 'x'", { answer: [1] })
    expect('failure' in answer).toBe(true)
  })
})
