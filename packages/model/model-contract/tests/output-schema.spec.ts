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

describe('the output schema in the words of a model call', () => {
  const plain = object({ city: { type: 'string' }, n: { type: 'integer' } })

  it('names the schema the output schema and the text the reply', () => {
    expect(outputSchemaDefect(json(RICH))).toBeNull()
    expect(outputSchemaDefect(json({ type: 'string' }))).toBe(
      'the output schema is not of type object',
    )
    expect(readOutputSchema(plain)).toEqual({ ok: json(plain) })
    expect(outputMisfit(json(plain), json({ city: 'Paris', n: 2 }))).toBeNull()
    expect(outputValueOf(json(plain), '{"city": "Paris", "n": 2}')).toEqual({
      ok: { city: 'Paris', n: 2 },
    })
    expect(outputValueOf(json(plain), 'Paris')).toEqual({ failure: 'the reply is not JSON' })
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
