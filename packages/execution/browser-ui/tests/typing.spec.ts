import { describe, expect, it } from 'vitest'
import { addressOf, pageKey } from '../src/model/typing.ts'

describe('what a key says to the page', () => {
  const none = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false }
  it('loads it again where it is asked to, and is the key it is otherwise', () => {
    expect(pageKey({ ...none, metaKey: true, key: 'r' })).toEqual({ act: 'reload' })
    expect(pageKey({ ...none, key: 'r' })).toEqual({ act: 'key', key: 'r' })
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
