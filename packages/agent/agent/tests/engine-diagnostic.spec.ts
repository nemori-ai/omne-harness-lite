import { describe, expect, it } from 'vitest'
import { disclosedOf } from '../src/engine/end-steps.ts'

describe('the diagnostic a node fault of the loop engine carries (Agent SPEC 188)', () => {
  it('is only the line the producer of the failure disclosed, never its reason or diagnostic', () => {
    const limit = 'command_limit: maxCommandBytes 5 > 4'
    expect(
      disclosedOf({ kind: 'invalid', field: 'storage', reason: 'private', disclosed: limit }),
    ).toBe(limit)
    expect(
      disclosedOf({ kind: 'unavailable', owner: 'o', diagnostic: 'private', disclosed: 'x' }),
    ).toBe('x')
    expect(disclosedOf({ kind: 'invalid', field: 'node', reason: 'private' })).toBe('')
    expect(disclosedOf({ kind: 'unavailable', owner: 'o', diagnostic: 'private' })).toBe('')
    expect(disclosedOf({ kind: 'denied', action: 'access' })).toBe('')
  })

  it('carries nothing for an empty line', () => {
    expect(disclosedOf({ kind: 'invalid', field: 'f', reason: 'r', disclosed: '' })).toBe('')
  })

  it('turns line breaks and control characters into spaces', () => {
    const said = disclosedOf({
      kind: 'invalid',
      field: 'f',
      reason: 'r',
      disclosed: 'a\u007fb\u0000c\r\nd\te',
    })
    expect(said).toBe('a b c  d e')
  })

  it('is cut to 200 characters', () => {
    const long = disclosedOf({
      kind: 'invalid',
      field: 'f',
      reason: 'r',
      disclosed: `first\nsecond ${'x'.repeat(400)}`,
    })
    expect(long).toHaveLength(200)
    expect(long.startsWith('first second x')).toBe(true)
    expect(
      disclosedOf({ kind: 'invalid', field: 'f', reason: 'r', disclosed: 'y'.repeat(200) }),
    ).toHaveLength(200)
  })
})
