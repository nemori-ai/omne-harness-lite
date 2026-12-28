import { expect, it } from 'vitest'
import { isDisturbed, isInterrupted, type Seen } from '../src/seen.ts'

const quiet: Seen = {
  isBack: false,
  shown: [],
  went: [],
  msInFront: {},
  windowsMoved: 0,
  displaysMoved: [],
  copies: 0,
}

it.each<[string, Partial<Seen>, boolean]>([
  ['nothing', {}, false],
  ['a press on the keyboard', { isBack: true }, true],
  ['a window that came up', { shown: [{ name: 'Mail', places: ['0: (0, 0)'] }] }, true],
  ['the stop in the bar of menus', { shown: [{ name: 'omne', places: ['25: (0, 0)'] }] }, false],
  ['a window of omne itself', { shown: [{ name: 'omne', places: ['0: (0, 0)'] }] }, true],
  ['a window that was moved', { windowsMoved: 1 }, true],
  ['the clipboard written to', { copies: 1 }, true],
  ['the front, given back at once', { msInFront: { Mail: 100 } }, false],
  ['the front, taken', { msInFront: { Mail: 101 } }, true],
])('%s', (_, seen, isOne) => {
  expect(isDisturbed({ ...quiet, ...seen })).toBe(isOne)
})

it('tells what was taken from the person from what only came up', () => {
  const shown = [{ name: 'Mail', places: ['0: (0, 0)'] }]
  expect(isInterrupted({ ...quiet, shown })).toBe(false)
  expect(isInterrupted({ ...quiet, shown, copies: 1 })).toBe(true)
})
