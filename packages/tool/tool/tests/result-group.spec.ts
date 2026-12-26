import { describe, expect, it } from 'vitest'
import { releasedResultValue } from '../src/ledger-result-material.ts'
import { checkMessage } from '../src/tools-results.ts'

const base = {
  content: [],
  data: { kind: 'none' as const },
  original: { kind: 'none' as const },
  attachments: [],
}

describe('ephemeralGroup on tool results', () => {
  it('checkMessage keeps a valid group, omits an absent one and refuses a bad one', () => {
    const kept = checkMessage({ ...base, ephemeralGroup: 'browser:read:1.1:text:page' })
    expect(kept).toEqual({ ok: { ...base, ephemeralGroup: 'browser:read:1.1:text:page' } })
    const plain = checkMessage(base)
    if (!('ok' in plain)) throw new Error('expected ok')
    expect(Object.hasOwn(plain.ok, 'ephemeralGroup')).toBe(false)
    expect(checkMessage({ ...base, ephemeralGroup: '' })).toEqual({
      failure: { reason: 'invalid-tools-group' },
    })
    expect(checkMessage({ ...base, ephemeralGroup: 'a'.repeat(129) })).toEqual({
      failure: { reason: 'invalid-tools-group' },
    })
    expect(checkMessage({ ...base, ephemeralGroup: 'a\u0001b' })).toEqual({
      failure: { reason: 'invalid-tools-group' },
    })
    expect(checkMessage({ ...base, extra: 1 })).toEqual({
      failure: { reason: 'invalid-tools-result' },
    })
  })

  it('releasedResultValue keeps the directories a call entered', () => {
    const visit = { workspace: 'w', instance: 'i', generation: '0', directories: ['/a'] }
    for (const visited of [{ directoryVisits: [visit] }, { directoryVisit: visit }])
      expect(releasedResultValue({ ...base, ...visited })).toMatchObject(visited)
  })

  it('releasedResultValue preserves a group and leaves an unset one absent', () => {
    const withGroup = releasedResultValue({ ...base, ephemeralGroup: 'browser:act:1.1' })
    expect(withGroup.ephemeralGroup).toBe('browser:act:1.1')
    const plain = releasedResultValue(base)
    expect(Object.hasOwn(plain, 'ephemeralGroup')).toBe(false)
  })

  it.each(['a', 'a'.repeat(128), '😀'.repeat(128), 'a b', 'a~b', 'a b'])(
    'checkMessage accepts the boundary group %j',
    group => {
      expect(checkMessage({ ...base, ephemeralGroup: group })).toEqual({
        ok: { ...base, ephemeralGroup: group },
      })
    },
  )

  it.each([
    '',
    'a'.repeat(129),
    '😀'.repeat(129),
    '\u0000',
    '\u001f',
    '\u007f',
    '\u0085',
    '\u009f',
  ])('checkMessage refuses the boundary group %j', group => {
    expect(checkMessage({ ...base, ephemeralGroup: group })).toEqual({
      failure: { reason: 'invalid-tools-group' },
    })
  })

  it.each([7, null, {}, [], true, ['a']])('checkMessage refuses a non-string group %j', group => {
    expect(checkMessage({ ...base, ephemeralGroup: group })).toEqual({
      failure: { reason: 'invalid-tools-group' },
    })
  })

  it('checkMessage omits an absent group key', () => {
    const judged = checkMessage(base)
    if (!('ok' in judged)) throw new Error('expected ok')
    expect(Object.hasOwn(judged.ok, 'ephemeralGroup')).toBe(false)
  })
})
