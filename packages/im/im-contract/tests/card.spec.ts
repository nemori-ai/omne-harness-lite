import { describe, expect, it } from 'vitest'
import {
  fitsIn,
  pressOf,
  pressValue,
  shownEventOf,
  shownStep,
  type CardFace,
  type ImAbout,
  type ShownEvent,
  type ShownState,
} from '../src/index.ts'

const STATES: readonly ShownState[] = ['owed', 'putting', 'shown', 'unsure', 'ended']
const EVENTS: readonly ShownEvent[] = [
  'goes',
  'not-gone',
  'sent',
  'refused',
  'unknown',
  'fell',
  'closed',
]
describe('a card that is shown somewhere', () => {
  it('has one answer for every state and event, and goes again only where nothing went', () => {
    const table = STATES.map(state => [
      state,
      ...EVENTS.map(event => Object.values(shownStep(state, event)).filter(Boolean).join(' ')),
    ])
    expect(table).toEqual([
      ['owed', 'putting', 'owed', 'shown', 'ended', 'unsure', 'owed', 'ended'],
      ['putting', 'putting', 'owed', 'shown', 'ended', 'unsure', 'unsure look', 'ended'],
      ['shown', 'shown', 'shown', 'shown', 'shown', 'shown', 'shown', 'ended wipe'],
      ['unsure', 'unsure', 'unsure', 'shown', 'unsure', 'unsure', 'unsure', 'ended'],
      ['ended', 'ended', 'ended', 'ended', 'ended', 'ended', 'ended', 'ended'],
    ])
  })

  it('never went where it was told to wait or nobody was reached, and nowhere else', () => {
    const refused = (reason: string) => shownEventOf({ kind: 'refused', reason, gone: false })
    expect([
      shownEventOf({ kind: 'too-soon', afterMs: 1 }),
      refused('unreachable'),
      refused('cannot_dm_bot'),
      shownEventOf({ kind: 'unknown', reason: 'no-answer' }),
      shownEventOf({ kind: 'sent', id: 'm', place: 'd', topic: null }),
    ]).toEqual(['not-gone', 'not-gone', 'refused', 'unknown', 'sent'])
  })

  it('carries in a button which putting it is and the answer, and nothing else is read from one', () => {
    expect(pressOf(pressValue('k1', 'a:b'))).toEqual({ mark: 'k1', answer: 'a:b' })
    expect(['', 'k1', ':a', 'k1:'].map(pressOf)).toEqual([null, null, null, null])
  })

  it('can be pressed only where all of it can be shown', () => {
    const about = { buttons: true, maxChars: 10 } as ImAbout
    const button = (label = '好') => ({ value: 'k:1', label, isMain: false })
    const fits = (face: Partial<CardFace>, more: Partial<ImAbout> = {}) =>
      fitsIn({ text: '十个字十个字十个字十', buttons: [button()], ...face }, { ...about, ...more })
    expect([
      fits({}),
      fits({ buttons: Array.from({ length: 5 }, () => button('字'.repeat(75))) }),
    ]).toEqual([true, true])
    expect([
      fits({}, { buttons: false }),
      fits({ text: '十个字十个字十个字十一' }),
      fits({ buttons: [] }),
      fits({ buttons: Array.from({ length: 6 }, () => button()) }),
      fits({ buttons: [button('')] }),
      fits({ buttons: [button('字'.repeat(76))] }),
    ]).toEqual([false, false, false, false, false, false])
  })
})
