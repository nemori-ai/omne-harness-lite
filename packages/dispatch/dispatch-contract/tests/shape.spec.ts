import { expect, it } from 'vitest'
import { reportMisfit, reportShapeDefect } from '@omne-harness/dispatch-contract'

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
