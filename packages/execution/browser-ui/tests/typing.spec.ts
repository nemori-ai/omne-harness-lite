import { describe, expect, it } from 'vitest'
import { addressOf, keyed, pointed, wheeled } from '../src/model/typing.ts'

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
    ['r', { metaKey: true }, { act: 'reload' }],
    ['Shift', { shiftKey: true }, null],
    ['Process', {}, null],
  ] as const)('%s with %o', (key, held, said) => {
    expect(keyed({ ...none, ...held, key })).toEqual(said)
  })
})

describe('the address of what was typed', () => {
  it.each([
    [' https://a.test/x?y=1 ', 'https://a.test/x?y=1'],
    ['a.test', 'https://a.test'],
    ['a.test:8443/x', 'https://a.test:8443/x'],
    ['localhost:3000', 'http://localhost:3000'],
    ['127.0.0.1/x', 'http://127.0.0.1/x'],
    ['今天 天气', 'https://www.bing.com/search?q=%E4%BB%8A%E5%A4%A9%20%E5%A4%A9%E6%B0%94'],
    ['hello', 'https://www.bing.com/search?q=hello'],
    ['javascript:alert(1)', 'https://www.bing.com/search?q=javascript%3Aalert(1)'],
  ])('%s', (typed, address) => {
    expect(addressOf(typed)).toBe(address)
  })
})
