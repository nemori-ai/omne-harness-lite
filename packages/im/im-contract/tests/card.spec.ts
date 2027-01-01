import { describe, expect, it } from 'vitest'
import {
  fitsIn,
  pressOf,
  pressValue,
  shownStep,
  type CardFace,
  type ImAbout,
  type ShownEvent,
  type ShownState,
} from '../src/index.ts'

const STATES: readonly ShownState[] = ['putting', 'shown', 'unsure', 'ended']
const EVENTS: readonly ShownEvent[] = ['sent', 'refused', 'unknown', 'fell', 'closed']
describe('a card that is shown somewhere', () => {
  it('has one answer for every state and event, and is never put again', () => {
    const table = STATES.map(state => [
      state,
      ...EVENTS.map(event => Object.values(shownStep(state, event)).filter(Boolean).join(' ')),
    ])
    expect(table).toEqual([
      ['putting', 'shown', 'ended', 'unsure', 'unsure look', 'ended'],
      ['shown', 'shown', 'shown', 'shown', 'shown', 'ended wipe'],
      ['unsure', 'shown', 'unsure', 'unsure', 'unsure', 'ended'],
      ['ended', 'ended', 'ended', 'ended', 'ended', 'ended'],
    ])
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
