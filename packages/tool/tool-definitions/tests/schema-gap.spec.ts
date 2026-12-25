import { describe, expect, it } from 'vitest'
import { schemaGap, schemaProblems } from '../src/argument-check.ts'

const object = (properties: object, more: object = {}) => ({ type: 'object', properties, ...more })

describe('what the check of arguments can hold of a schema', () => {
  it('holds every keyword it checks, and the ones that only tell a reader something', () => {
    const schema = object(
      {
        city: { type: 'string', minLength: 1, maxLength: 9, pattern: '^[a-z]+$', title: 'City' },
        days: { type: 'integer', minimum: 1, maximum: 7, default: 3 },
        ratio: { type: 'number', exclusiveMinimum: 0, examples: [1] },
        sky: { enum: ['sunny', 'rain', null] },
        kind: { const: 'daily', description: 'The one kind there is.' },
        stops: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 4 },
        either: { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'One of two.' },
        extra: { type: 'object', additionalProperties: { type: 'boolean' } },
      },
      { required: ['city'], additionalProperties: false, $schema: 'x', $comment: 'y' },
    )
    expect(schemaGap(schema)).toBeNull()
  })

  it.each([
    [object({ a: { oneOf: [{ type: 'string' }] } }), 'params.a: oneOf'],
    [object({ a: { $ref: '#/$defs/x' } }), 'params.a: $ref'],
    [object({ a: { type: ['string', 'null'] } }), 'params.a: type'],
    [object({ a: { type: 'array', items: { not: {} } } }), 'params.a[]: not'],
    [object({ a: { anyOf: [{ type: 'string' }, { multipleOf: 2 }] } }), 'params.a: multipleOf'],
    [object({ a: { anyOf: [{ type: 'string' }], minLength: 2 } }), 'params.a: minLength'],
    [object({ a: { enum: [{ b: 1 }] } }), 'params.a: enum'],
    [object({ a: { enum: [] } }), 'params.a: enum'],
    [object({ a: { const: 1, enum: [1] } }), 'params.a: enum'],
    [object({ a: { type: 'string', pattern: '(' } }), 'params.a: pattern'],
    [object({ a: { type: 'string', minLength: '1' } }), 'params.a: minLength'],
    [object({ a: true }), 'params.a'],
    [object({}, { required: ['a'] }), 'params: required'],
    [object({}, { required: 'a' }), 'params: required'],
    [object({}, { additionalProperties: { type: 'text' } }), 'params.*: type'],
    [{ type: 'object', properties: [] }, 'params: properties'],
    [object({ a: { type: 'string', format: 'email' } }), 'params.a: format'],
  ])('says where %j asks for what is not checked', (schema, where) => {
    expect(schemaGap(schema)?.startsWith(`${where} `)).toBe(true)
  })

  it.each([[{}], [{ description: 'how much' }], [{ minimum: 1 }]])(
    'a field that must be there is missed whatever its schema %j says of its values',
    property => {
      const schema = object({ amount: property }, { required: ['amount'] })
      expect(schemaProblems(schema, {})).toEqual([
        expect.objectContaining({ at: 'amount', takes: 'it is missing; give it' }),
      ])
      expect(schemaProblems(schema, { amount: 2 })).toBeNull()
    },
  )

  it('a value the schema does not take is told at every place at once', () => {
    const schema = object(
      { city: { type: 'string' }, days: { type: 'integer', maximum: 7 } },
      { required: ['city'], additionalProperties: false },
    )
    expect(schemaProblems(schema, { days: 9, town: 'x' })?.map(({ at }) => at)).toEqual([
      'town',
      'city',
      'days',
    ])
  })
})
