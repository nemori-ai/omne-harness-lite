import { describe, expect, it } from 'vitest'
import { valueValidator } from '../src/definition.ts'
import type { SettingItem } from '../src/schema.ts'

const item = (valueSchema: Record<string, unknown>): SettingItem =>
  ({ valueSchema }) as unknown as SettingItem

describe('the validator of a value schema', () => {
  it('is compiled once for schemas of the same content, whatever the order of their members', () => {
    const first = valueValidator(item({ type: 'integer', minimum: 1, maximum: 9 }))
    const again = valueValidator(item({ maximum: 9, minimum: 1, type: 'integer' }))
    expect(first).toBeDefined()
    expect(again).toBe(first)
    expect(first?.(5)).toBe(true)
    expect(first?.(10)).toBe(false)
  })

  it('differs for another content, and each judges by its own schema', () => {
    const upToNine = valueValidator(item({ type: 'integer', maximum: 9 }))
    const upToTen = valueValidator(item({ type: 'integer', maximum: 10 }))
    expect(upToTen).not.toBe(upToNine)
    expect(upToNine?.(10)).toBe(false)
    expect(upToTen?.(10)).toBe(true)
  })

  it('takes a format that names a control and checks the rest of the schema; refuses one that would seem checked', () => {
    const drawn = valueValidator(
      item({
        type: 'object',
        format: 'media.converter-choices',
        additionalProperties: { type: 'string' },
      }),
    )
    expect([drawn?.({ voice: 'mine' }), drawn?.({ voice: 1 })]).toEqual([true, false])
    for (const format of ['uri', 'date', 'a.b.c', 'Media.choices'])
      expect(valueValidator(item({ type: 'string', format })), format).toBeUndefined()
  })

  it('answers undefined every time for a schema it does not compile', () => {
    const unsafe = item({ type: 'string', pattern: '^a+$' })
    const broken = item({ type: 'no-such-type' })
    expect([valueValidator(unsafe), valueValidator(unsafe)]).toEqual([undefined, undefined])
    expect([valueValidator(broken), valueValidator(broken)]).toEqual([undefined, undefined])
  })
})
