import { describe, expect, it } from 'vitest'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { judgeModelRequest } from '../src/judge-request.ts'
import {
  outputMisfit,
  outputSchemaDefect,
  outputValueOf,
  readOutputSchema,
} from '../src/output-schema.ts'
import { request } from './scripted-support.ts'

const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 32,
  maxItems: 1024,
  maxMembers: 1024,
  maxStringLength: 8192,
  maxNumberLength: 64,
}
function json(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error('the fixture is not JSON')
  return read.value
}
const object = (properties: Record<string, unknown>, more: object = {}) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
  ...more,
})
const RICH = object({
  verdict: { type: 'string', enum: ['pass', 'fail'], description: 'whether it holds' },
  checks: {
    type: 'array',
    items: object({
      name: { type: 'string' },
      ok: { type: 'boolean' },
      weight: { type: 'integer' },
    }),
  },
  source: object({
    title: { type: 'string' },
    missing: { type: 'null' },
    share: { type: 'number' },
  }),
})

describe('the output schemas a model call takes', () => {
  it('takes the subset every supporting record was measured on', () => {
    expect(outputSchemaDefect(json(RICH))).toBeNull()
    expect(outputSchemaDefect(json(object({})))).toBeNull()
    const described = object(
      { list: { type: 'array', description: 'some', items: { type: 'string' } } },
      { description: 'all of it' },
    )
    expect(outputSchemaDefect(json(described))).toBeNull()
  })

  it.each([
    ['a schema that is no object', ['object'], ' is not a schema'],
    ['a root that is no object type', { type: 'string' }, ' is not of type object'],
    [
      'a type it does not know',
      object({ a: { type: 'date' } }),
      '/properties/a/type is not a type',
    ],
    [
      'a type written as a list',
      object({ a: { type: ['string', 'null'] } }),
      '/properties/a/type is not a type',
    ],
    ['a schema without a type', object({ a: {} }), '/properties/a/type is not a type'],
    [
      'a keyword outside the subset',
      object({ a: { type: 'string', minLength: 1 } }),
      '/properties/a/minLength is not a keyword it takes',
    ],
    [
      'a keyword of another type',
      object({ a: { type: 'string', items: { type: 'string' } } }),
      '/properties/a/items is not a keyword it takes',
    ],
    ['an enum on an object', object({}, { enum: [{}] }), '/enum is not a keyword it takes'],
    [
      'a reference',
      object({ a: { type: 'string', $ref: '#' } }),
      '/properties/a/$ref is not a keyword it takes',
    ],
    [
      'an object that takes other properties',
      object({}, { additionalProperties: true }),
      '/additionalProperties is not false',
    ],
    [
      'an object that does not say',
      { type: 'object', properties: {}, required: [] },
      '/additionalProperties is not false',
    ],
    [
      'an object without properties',
      { type: 'object', required: [], additionalProperties: false },
      '/properties is not a mapping of schemas',
    ],
    [
      'a property left optional',
      object({ a: { type: 'string' } }, { required: [] }),
      '/required does not list every property once',
    ],
    [
      'a required name that is no property',
      object({}, { required: ['a'] }),
      '/required does not list every property once',
    ],
    [
      'a required name twice',
      object({ a: { type: 'string' } }, { required: ['a', 'a'] }),
      '/required does not list every property once',
    ],
    [
      'a required that is no list of names',
      object({ a: { type: 'string' } }, { required: [1] }),
      '/required does not list every property once',
    ],
    [
      'an object that names nothing required',
      { type: 'object', properties: {}, additionalProperties: false },
      '/required does not list every property once',
    ],
    [
      'a required that is no list',
      object({}, { required: 'a' }),
      '/required does not list every property once',
    ],
    [
      'a required name beside something that is no name',
      object({ a: { type: 'string' } }, { required: ['a', 1] }),
      '/required does not list every property once',
    ],
    [
      'a defect in a later property',
      object({ a: { type: 'string' }, b: { type: 'x' } }),
      '/properties/b/type is not a type',
    ],
    [
      'an enum that is no list',
      object({ a: { type: 'string', enum: 'pass' } }),
      '/properties/a/enum is not a list of values of its type',
    ],
    [
      'a list without its items',
      object({ a: { type: 'array' } }),
      '/properties/a/items is not a schema',
    ],
    [
      'an empty enum',
      object({ a: { type: 'string', enum: [] } }),
      '/properties/a/enum is not a list of values of its type',
    ],
    [
      'an enum of another type',
      object({ a: { type: 'integer', enum: [1, 'two'] } }),
      '/properties/a/enum is not a list of values of its type',
    ],
    [
      'a description that is no text',
      object({ a: { type: 'string', description: 3 } }),
      '/properties/a/description is not text',
    ],
    [
      'a defect deep inside',
      object({ a: { type: 'array', items: object({ b: { type: 'x' } }) } }),
      '/properties/a/items/properties/b/type is not a type',
    ],
  ])('refuses %s, saying where', (_, schema, defect) => {
    expect(outputSchemaDefect(json(schema))).toBe(`the output schema${defect}`)
  })
})

describe('a value held to an output schema', () => {
  const fit = {
    verdict: 'pass',
    checks: [{ name: 'pressure', ok: true, weight: 3 }],
    source: { title: 'a book', missing: null, share: 0.5 },
  }
  const held = (value: unknown) => outputMisfit(json(RICH), json(value))

  it('fits when every property is there with a value of its type, and nothing else', () => {
    expect(held(fit)).toBeNull()
    expect(held({ ...fit, checks: [] })).toBeNull()
    expect(held({ ...fit, source: { ...fit.source, share: 2 } })).toBeNull()
  })

  it.each([
    ['a value that is no object', [fit], ' is not an object'],
    ['a missing property', { verdict: 'pass', checks: [] }, '/source is missing'],
    ['a property the schema does not have', { ...fit, more: 1 }, '/more is not a property'],
    [
      'a value outside the enum',
      { ...fit, verdict: 'maybe' },
      '/verdict is none of the values allowed',
    ],
    ['text where a list goes', { ...fit, checks: 'none' }, '/checks is not a list'],
    [
      'a wrong item of a list',
      { ...fit, checks: [fit.checks[0], { name: 1, ok: true, weight: 1 }] },
      '/checks/1/name is not text',
    ],
    [
      'a fraction where a whole number goes',
      { ...fit, checks: [{ name: 'a', ok: true, weight: 1.5 }] },
      '/checks/0/weight is not a whole number',
    ],
    [
      'text where a number goes',
      { ...fit, source: { ...fit.source, share: '0.5' } },
      '/source/share is not a number',
    ],
    [
      'a number where a truth value goes',
      { ...fit, checks: [{ name: 'a', ok: 1, weight: 1 }] },
      '/checks/0/ok is not true or false',
    ],
    [
      'a value where null goes',
      { ...fit, source: { ...fit.source, missing: 'x' } },
      '/source/missing is not null',
    ],
  ])('does not fit with %s, saying where', (_, value, misfit) => {
    expect(held(value)).toBe(`the value${misfit}`)
  })

  it('takes a whole number written with an exponent or a zero fraction', () => {
    const schema = json(object({ n: { type: 'integer' } }))
    const read = readJsonText('{"n": 1.0e2}', LIMITS)
    expect(read.kind === 'ok' && outputMisfit(schema, read.value)).toBeNull()
  })

  it('holds an enum of numbers by their value, not their spelling', () => {
    const schema = json(object({ n: { type: 'number', enum: [1, 2.5] } }))
    const read = readJsonText('{"n": 1.0}', LIMITS)
    expect(read.kind === 'ok' && outputMisfit(schema, read.value)).toBeNull()
    expect(outputMisfit(schema, json({ n: 3 }))).toBe('the value/n is none of the values allowed')
  })

  it('holds an enum of true, false or null by the value itself', () => {
    const schema = json(
      object({ b: { type: 'boolean', enum: [true] }, z: { type: 'null', enum: [null] } }),
    )
    expect(outputMisfit(schema, json({ b: true, z: null }))).toBeNull()
    expect(outputMisfit(schema, json({ b: false, z: null }))).toBe(
      'the value/b is none of the values allowed',
    )
  })
})

describe('an output schema as a caller writes it, and a reply read under it', () => {
  const plain = object({ city: { type: 'string' }, n: { type: 'integer' } })

  it('is read from plain JSON data into the schema a request carries', () => {
    expect(readOutputSchema(plain)).toEqual({ ok: json(plain) })
  })

  it('is refused with what is wrong: not JSON data, or a schema outside the subset', () => {
    const loop: Record<string, unknown> = {}
    loop['self'] = loop
    for (const bad of [loop, () => 1, undefined, 10n])
      expect(readOutputSchema(bad)).toEqual({ failure: 'the output schema is not JSON data' })
    expect(readOutputSchema({ type: 'string' })).toEqual({
      failure: 'the output schema is not of type object',
    })
  })

  it('a schema outside the subset holds no value: its defect is the answer', () => {
    const outside = json({ type: 'string' })
    const defect = 'the output schema is not of type object'
    expect(outputMisfit(outside, json('text'))).toBe(defect)
    expect(outputValueOf(outside, '"text"')).toEqual({ failure: defect })
  })

  it('reads a reply that fits as its value', () => {
    expect(outputValueOf(json(plain), ' {"city": "Paris", "n": 2}\n')).toEqual({
      ok: { city: 'Paris', n: 2 },
    })
  })

  it('says why a reply is no value of the schema: it is not JSON, or it does not fit', () => {
    expect(outputValueOf(json(plain), '{"city": "Par')).toEqual({
      failure: 'the reply is not JSON',
    })
    expect(outputValueOf(json(plain), 'Paris')).toEqual({ failure: 'the reply is not JSON' })
    expect(outputValueOf(json(plain), '[{"city": "Paris", "n": 2}]')).toEqual({
      failure: 'the reply does not fit its schema: the value is not an object',
    })
  })
})

describe('the output schema as a parameter of an llm request', () => {
  const withParameter = (value: unknown) => ({
    ...request,
    parameters: [{ kind: 'output-schema', value }],
  })

  it('is taken when it is a schema of the subset', () => {
    const judged = judgeModelRequest('llm', withParameter(json(RICH)))
    expect(judged).toMatchObject({
      ok: { parameters: [{ kind: 'output-schema', value: json(RICH) }] },
    })
  })

  it('is refused when it is no JSON value or a schema outside the subset', () => {
    expect(judgeModelRequest('llm', withParameter(RICH))).toMatchObject({
      failure: { field: expect.stringContaining('/parameters/0/value'), reason: 'json' },
    })
    expect(judgeModelRequest('llm', withParameter(json({ type: 'string' })))).toMatchObject({
      failure: { field: expect.stringContaining('/parameters/0/value'), reason: 'value' },
    })
  })
})
