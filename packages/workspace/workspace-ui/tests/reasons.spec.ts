import { because, COPY_REASONS, reasonOf, type CopyReason } from '@omne-harness/workspace-contract'
import { expect, expectTypeOf, it } from 'vitest'
import { reasonSaid, withReason, type ReasonWord } from '../src/model/reasons.ts'

const ABOUT = 'one: two'

it('no word a reason begins with is left without words for a person', () => {
  expectTypeOf<CopyReason>().toEqualTypeOf<ReasonWord>()
})

it.each(COPY_REASONS)(
  '%s is told in words for a person, and what was said by others is kept apart',
  word => {
    for (const about of ['', ABOUT]) {
      const { words, raw } = reasonSaid(because(word, about))
      expect(reasonOf(because(word, about))).toEqual({ word, about })
      if (word !== 'said') expect(words).toMatch(/\p{Script=Han}/u)
      expect(words ?? '').not.toContain(word)
      expect(raw).not.toBe('')
      if (raw !== null) expect(ABOUT).toContain(raw)
    }
  },
)

it('a word nobody knows is what somebody said', () => {
  expect(reasonSaid('fatal: not a git repository')).toEqual({
    words: null,
    raw: 'fatal: not a git repository',
  })
  expect(reasonSaid('constructor')).toEqual({ words: null, raw: 'constructor' })
  expect(reasonSaid('')).toEqual({ words: null, raw: null })
})

it('how a preparation ended and what it printed are told apart', () => {
  expect(reasonSaid('prepare-exit: 1: ERR\nno lockfile')).toEqual({
    words: '检查之前的准备没做成，退出码 1',
    raw: 'ERR\nno lockfile',
  })
  expect(reasonSaid('prepare-exit: 127: ')).toMatchObject({ raw: null })
})

it('words are joined to what they are the reason of, and what has none stands alone', () => {
  expect(withReason('没验成', 'timed-out: 600')).toBe('没验成：检查跑了 600 秒还没跑完')
  expect(withReason('没验成', 'said: boom')).toBe('没验成')
})
