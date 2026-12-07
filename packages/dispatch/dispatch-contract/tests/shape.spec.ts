import { expect, it } from 'vitest'
import {
  inputMisfit,
  inputShapeDefect,
  reportMisfit,
  reportShapeDefect,
} from '@omne-harness/dispatch-contract'

const SHAPE = {
  type: 'object',
  properties: { city: { type: 'string' } },
  required: ['city'],
  additionalProperties: false,
}

it('a report shape is a schema of the subset, in the words of a dispatch', () => {
  expect(reportShapeDefect(SHAPE)).toBeNull()
  expect(reportShapeDefect({ type: 'string' })).toBe('the report shape is not of type object')
  expect(reportShapeDefect({ ...SHAPE, additionalProperties: true })).toBe(
    'the report shape/additionalProperties is not false',
  )
})

it('a report is held to its shape as JSON text', () => {
  expect(reportMisfit(SHAPE, '{"city": "Paris"}')).toBeNull()
  expect(reportMisfit(SHAPE, '{"city": 1}')).toBe(
    'the report does not fit its schema: the value/city is not text',
  )
  expect(reportMisfit(SHAPE, 'Paris')).toBe('the report is not JSON')
})

it('the input of a workflow definition is held to the shape the definition declares, in its own words (C309)', () => {
  expect(inputShapeDefect(SHAPE)).toBeNull()
  expect(inputShapeDefect({ type: 'string' })).toBe('the input shape is not of type object')
  expect(inputMisfit(SHAPE, '{"city": "Paris"}')).toBeNull()
  expect(inputMisfit(SHAPE, '{"city": 1}')).toBe(
    'the input does not fit its schema: the value/city is not text',
  )
  expect(inputMisfit(SHAPE, 'Paris')).toBe('the input is not JSON')
})
