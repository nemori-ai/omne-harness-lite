import { expect, it } from 'vitest'
import type { LandingId, LineOfWork } from '../src/copy-values.ts'
import { mayMoveAgain, onHanding, type HandingAct } from '../src/handing.ts'
import type { Sorting } from '../src/landed-service.ts'

const [one, bee] = ['one', 'bee'] as unknown as readonly [LineOfWork, LineOfWork]
const landing = 'landing-1' as LandingId
const NOBODY: Sorting = { kind: 'nobody' }
const ASKED: Sorting = { kind: 'asked', line: one }
const SORTED: Sorting = { kind: 'sorted', line: one, atMs: 5, landing }
const NOT_SORTED: Sorting = { kind: 'not-sorted', line: one, reason: 'said: later' }
const [OWED, GOING] = [
  { id: 'w1', isGoing: false },
  { id: 'w1', isGoing: true },
]
const given = (line: LineOfWork): HandingAct => ({ act: 'given', line, word: 'w2' })
const going = (word: string): HandingAct => ({ act: 'going', line: bee, word })
const nobody = (word: string): HandingAct => ({ act: 'settled', word, taken: { kind: 'nobody' } })
const told = (line: LineOfWork): HandingAct => ({
  act: 'settled',
  word: 'w1',
  taken: { kind: 'told', line },
})
const ended = (line: LineOfWork, isLeft: boolean): HandingAct => ({
  act: 'round-ended',
  line,
  isLeft,
  by: landing,
  said: 'said: later',
  atMs: 5,
})

it.each([
  ['a person names one', NOBODY, null, given(one), [ASKED, { id: 'w2', isGoing: false }]],
  [
    'another than before',
    ASKED,
    GOING,
    given(bee),
    [
      { kind: 'asked', line: bee },
      { ...OWED, id: 'w2' },
    ],
  ],
  ['the one that is at it', ASKED, GOING, given(one), null],
  ['one that did not do it, again', NOT_SORTED, null, given(one), [ASKED, { ...OWED, id: 'w2' }]],
  ['once it is done', SORTED, null, given(bee), null],
  ['its word goes', NOBODY, OWED, going('w1'), [{ kind: 'asked', line: bee }, GOING]],
  ['its word goes twice', ASKED, GOING, going('w1'), [ASKED, GOING]],
  ['an earlier word goes', ASKED, OWED, going('w0'), null],
  ['a word goes where none is owed', NOBODY, null, going('w1'), null],
  ['nobody can hear it', ASKED, GOING, nobody('w1'), [NOBODY, null]],
  ['nobody can hear it, and it was tried', NOT_SORTED, GOING, nobody('w1'), [NOT_SORTED, null]],
  ['an earlier word is settled', ASKED, GOING, nobody('w0'), null],
  ['it was told', ASKED, GOING, told(one), [ASKED, null]],
  ['it was told after its round ended', SORTED, GOING, told(one), [SORTED, null]],
  ['told another', ASKED, GOING, told(bee), [{ kind: 'asked', line: bee }, null]],
  ['told, and nobody noted that it went', NOT_SORTED, OWED, told(one), [ASKED, null]],
  ['a round ends with some of it left', ASKED, null, ended(one, true), [NOT_SORTED, null]],
  ['a round ends with none of it left', ASKED, GOING, ended(one, false), [SORTED, GOING]],
  ['a round that did not hear of it ends', ASKED, OWED, ended(one, false), null],
  ['a round of another ends', ASKED, null, ended(bee, false), null],
  ['a round ends with nobody at it', NOBODY, null, ended(one, false), null],
  ['a later round of the one that did it', SORTED, null, ended(one, true), null],
] as const)('%s', (_, sorting, word, act, after) => {
  const now = after === null ? null : { sorting: after[0], word: after[1] }
  expect(onHanding({ sorting, word }, act)).toEqual(now)
})

it('it is tried again once a line has done it, or while nobody is at it and no part of it is out', () => {
  const may = [NOBODY, ASKED, SORTED, NOT_SORTED].map(sorting => [
    mayMoveAgain(sorting, false),
    mayMoveAgain(sorting, true),
  ])
  expect(may).toEqual([
    [true, false],
    [false, false],
    [true, true],
    [true, false],
  ])
})
