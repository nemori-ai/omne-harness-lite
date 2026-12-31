import { expect, it } from 'vitest'
import { thrownWords } from '../src/thrown.ts'

const withStack = (stack: string | undefined, message = 'said') =>
  Object.assign(new RangeError(message), { stack })

it.each([
  ['a function in a file', '    at cutOf (/srv/app/media.js:12:7)', ' at cutOf media.js:12'],
  ['a file URL and no function', '    at file:///srv/app/media.js:12:7', ' at media.js:12'],
  [
    'an awaited method',
    '    at async Kit.prepare (C:\\app\\kit.js:3:1)',
    ' at Kit.prepare kit.js:3',
  ],
  ['a name that is no word', '    at Object.<anonymous> (/srv/app/a.js:1:2)', ' at a.js:1'],
  ['no file', '    at <anonymous>', ''],
])('names the class of an error and its place: %s', (_name, frame, place) => {
  expect(thrownWords(withStack(`RangeError: said\n${frame}\n    at later (b.js:9:9)`))).toBe(
    `RangeError${place}`,
  )
})

it('says nothing of the message, also when it looks like a frame or the stack does not follow it', () => {
  const message = 'dear diary\n    at secret (diary.js:1:2)'
  expect(
    thrownWords(withStack(`RangeError: ${message}\n    at cutOf (/a/media.js:12:7)`, message)),
  ).toBe('RangeError at cutOf media.js:12')
  expect(thrownWords(withStack(`Other: ${message}`, message))).toBe('RangeError')
  expect(thrownWords(withStack(undefined, message))).toBe('RangeError')
  expect(thrownWords(Object.assign(new Error('x'), { name: 'dear diary' }))).toMatch(/^Error at /u)
})

it('names what is no error by its type', () => {
  expect(thrownWords('dear diary')).toBe('a thrown string')
  expect(thrownWords(null)).toBe('a thrown object')
})
