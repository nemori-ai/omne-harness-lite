import { describe, expect, it } from 'vitest'
import { diagnosticOf } from '../src/engine/end-steps.ts'

describe('the diagnostic a node fault of the loop engine carries (Agent SPEC「终结」)', () => {
  it('names the field and the reason of an invalid answer', () => {
    expect(
      diagnosticOf({ kind: 'invalid', field: 'meter.image 0', reason: 'unsupported-format' }),
    ).toBe('field meter.image 0: unsupported-format')
  })

  it('is the line the producer disclosed when it disclosed one, never the reason beside it', () => {
    const limit = 'command_limit: maxCommandBytes 5 > 4'
    expect(
      diagnosticOf({ kind: 'invalid', field: 'storage', reason: 'private', disclosed: limit }),
    ).toBe(limit)
    expect(
      diagnosticOf({ kind: 'unavailable', owner: 'o', diagnostic: 'private', disclosed: 'x' }),
    ).toBe('x')
    expect(diagnosticOf({ kind: 'invalid', field: 'f', reason: 'r', disclosed: '' })).toBe(
      'field f: r',
    )
  })

  it('names what the other answers name, never the diagnostic of an unavailable one', () => {
    expect(diagnosticOf({ kind: 'conflict', operation: 'op-1' as never })).toBe('operation op-1')
    expect(diagnosticOf({ kind: 'commit-unknown', operation: 'op-2' as never })).toBe(
      'operation op-2',
    )
    expect(diagnosticOf({ kind: 'denied', action: 'access' })).toBe('action access')
    expect(diagnosticOf({ kind: 'unavailable', owner: 'o', diagnostic: 'private' })).toBe('o')
    expect(diagnosticOf({ kind: 'unsupported' })).toBe('unsupported')
    expect(diagnosticOf({ kind: 'reclaimed' })).toBe('reclaimed')
  })

  it('turns line breaks and control characters into spaces', () => {
    const said = diagnosticOf({
      kind: 'invalid',
      field: 'f',
      reason: 'r',
      disclosed: 'a\u007fb\u0000c\r\nd\te',
    })
    expect(said).toBe('a b c  d e')
  })

  it('is cut to 200 characters', () => {
    const long = diagnosticOf({
      kind: 'invalid',
      field: 'f',
      reason: 'r',
      disclosed: `first\nsecond ${'x'.repeat(400)}`,
    })
    expect(long).toHaveLength(200)
    expect(long.startsWith('first second x')).toBe(true)
  })
})
