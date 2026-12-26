import { readJsonText } from '@omne-harness/json-text'
import { misfit, shapeProblem, describe as shapeText } from '@omne-harness/shape'
import { expect, it } from 'vitest'
import { shapeOfSchema } from '../src/schema-shape.ts'
import { shapeMisfit } from '../src/shape.ts'

const WORDS = { schema: 'the schema', text: 'the text' }
const LIMITS = {
  maxBytes: 1_048_576,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 512,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}

const tagged = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value) ?? 'null', LIMITS)
  if (read.kind !== 'ok') throw new Error('the value is not JSON')
  return read.value
}

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['city', 'days', 'sky', 'hours'],
  properties: {
    city: { type: 'string', description: 'where to look' },
    days: { type: 'integer' },
    sky: { type: 'string', enum: ['sunny', 'rain'] },
    hours: { type: 'array', items: { type: 'number' } },
  },
}

it('a schema of the subset reads as a shape, and what the schema takes the shape takes', () => {
  const shape = shapeOfSchema(schema)
  expect(shape).not.toBeNull()
  expect(shapeProblem(shape)).toBeNull()
  for (const value of [
    { city: 'Paris', days: 2, sky: 'sunny', hours: [] },
    { city: 'Paris', days: 2, sky: 'rain', hours: [1, 2.5] },
  ]) {
    expect(shapeMisfit(tagged(schema), tagged(value), WORDS)).toBeNull()
    expect(misfit(shape as never, value), JSON.stringify(value)).toBeNull()
  }
})

it('what the schema refuses, the shape refuses as well', () => {
  const shape = shapeOfSchema(schema)
  for (const value of [
    { city: 7, days: 2, sky: 'rain', hours: [] },
    { city: 'Paris', sky: 'rain', hours: [] },
    { city: 'Paris', days: 1.5, sky: 'rain', hours: [] },
    { city: 'Paris', days: 2, sky: 'snow', hours: [] },
    { city: 'Paris', days: 2, sky: 'rain', hours: ['one'] },
  ]) {
    expect(shapeMisfit(tagged(schema), tagged(value), WORDS)).not.toBeNull()
    expect(misfit(shape as never, value), JSON.stringify(value)).not.toBeNull()
  }
})

it('a projected schema prints as a type declaration, with what each place says', () => {
  const printed = shapeText(shapeOfSchema(schema) as never, { depth: 3 }).join('\n')
  expect(printed).toContain('city: text')
  expect(printed).toContain('days: whole number')
  expect(printed).toContain('sky: "sunny" | "rain"')
  expect(printed).toContain('hours: number[]')
  expect(printed).toContain('where to look')
})

it('anything outside the subset is no shape, rather than a shape of the wrong kind', () => {
  for (const outside of [
    { type: 'object' },
    { type: 'nothing' },
    { type: 'object', properties: {}, required: [], additionalProperties: true },
    'not a schema',
    42,
  ])
    expect(shapeOfSchema(outside), JSON.stringify(outside)).toBeNull()
})

it('a property named __proto__ is a field of the shape', () => {
  const properties = JSON.parse('{"__proto__":{"type":"string"}}') as object
  const shape = shapeOfSchema({
    type: 'object',
    additionalProperties: false,
    required: ['__proto__'],
    properties,
  })
  expect(shape?.kind === 'object' ? Object.keys(shape.fields) : null).toEqual(['__proto__'])
})
