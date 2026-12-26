import { describe, expect, it } from 'vitest'
import { keyed, pointed, wheeled } from '../src/live/live-input.ts'

const none = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false }
const box = { left: 100, top: 50, width: 400, height: 200 }

describe('where the person points', () => {
  it('is a share of the picture, held to it when the pointer is outside', () => {
    expect(pointed({ clientX: 300, clientY: 150, ...none }, box)).toEqual({
      at: { x: 5_000, y: 5_000 },
    })
    expect(pointed({ clientX: 0, clientY: 999, ...none, shiftKey: true }, box)).toEqual({
      at: { x: 0, y: 10_000 },
      held: ['Shift'],
    })
    expect(pointed({ clientX: 1, clientY: 1, ...none }, { ...box, width: 0, height: 0 })).toEqual({
      at: { x: 0, y: 0 },
    })
  })

  it('turns the page as far as the wheel turned, in pixels of the page, lines made pixels', () => {
    const turn = (deltaX: number, deltaY: number, deltaMode = 0, scale = 1) => {
      const {
        at: _at,
        act: _act,
        ...way
      } = wheeled({ clientX: 100, clientY: 50, ...none, deltaX, deltaY, deltaMode }, box, scale)
      return way
    }
    expect(turn(0, 30)).toEqual({ down: 30 })
    expect(turn(-7, -30)).toEqual({ up: 30, left: 7 })
    expect(turn(4, 30, 0, 2)).toEqual({ down: 15, right: 2 })
    expect(turn(0, 3, 1)).toEqual({ down: 48 })
  })
})

describe('what a key says to the page', () => {
  it.each([
    ['a', {}, { act: 'key', key: 'a' }],
    [' ', {}, { act: 'key', key: ' ' }],
    ['A', { shiftKey: true }, { act: 'key', key: 'A' }],
    ['+', { shiftKey: true }, { act: 'text', text: '+' }],
    ['é', {}, { act: 'text', text: 'é' }],
    ['å', { altKey: true }, null],
    ['Enter', {}, { act: 'key', key: 'Enter' }],
    ['ArrowLeft', { shiftKey: true, altKey: true }, { act: 'key', key: 'Alt+Shift+ArrowLeft' }],
    ['c', { metaKey: true }, { act: 'key', key: 'Meta+c' }],
    ['v', { metaKey: true }, null],
    ['r', { metaKey: true }, { act: 'key', key: 'Meta+r' }],
    ['Shift', { shiftKey: true }, null],
    ['Process', {}, null],
  ] as const)('%s with %o', (key, held, said) => {
    expect(keyed({ ...none, ...held, key })).toEqual(said)
  })
})
