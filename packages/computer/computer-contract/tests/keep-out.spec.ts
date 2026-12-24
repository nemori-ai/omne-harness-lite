import { describe, expect, it } from 'vitest'
import {
  listedKey,
  readListChanges,
  releaseKeyOf,
  releaseTargetIn,
} from '@omne-harness/computer-contract'

describe('what a lasting answer covers', () => {
  it.each([
    ['com.example.notes@TEAM', null, 'com.example.notes@TEAM'],
    ['com.example.surf@TEAM', 'https://a.example', 'com.example.surf@TEAM https://a.example'],
    ['com.example.surf@TEAM', 'http://localhost:3000', null],
    ['com.example.surf@TEAM', 'about:', null],
    ['unsigned@/Applications/My Own App.app', null, null],
    ['unsigned@/Applications/My Own App.app', 'https://a.example', null],
    ['unsigned@/Applications/All about: me.app', null, null],
  ])('is read back from the words it is stored in: %s %s', (app, site, words) => {
    const key = releaseKeyOf({ app, site })
    if (words !== null) expect(key).toBe(words)
    expect(releaseTargetIn(key)).toEqual({ app, site })
  })
})

it('an entry of the list is named by the application, or by the kind the person can let in', () => {
  expect(listedKey({ app: 'com.example.notes' })).toBe('com.example.notes')
  expect(listedKey({ opens: 'web-addresses' })).toBe('opens:web-addresses')
})

it('changes are read whole or not at all, so that a value nobody can read is never taken for no change', () => {
  const change = { change: 'keep-out', key: 'a', name: 'A' }
  expect(readListChanges([change])).toEqual([change])
  expect(readListChanges([])).toEqual([])
  expect(readListChanges([{ ...change, change: 'let-in' }])).toHaveLength(1)
  for (const wrong of [
    undefined,
    null,
    {},
    'a',
    [change, { ...change, change: 'maybe' }],
    [null],
    [{ ...change, key: 1 }],
    [{ ...change, name: 1 }],
  ])
    expect(readListChanges(wrong)).toBeUndefined()
})
