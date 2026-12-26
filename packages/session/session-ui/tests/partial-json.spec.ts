import { describe, expect, it } from 'vitest'
import { partialJson } from '../src/model/partial-json.ts'

const WHOLE = {
  name: 'draw__ui',
  arguments: {
    code: '<p>"a" \\ 你好 😀\n\t</p>',
    width: -1.5e3,
    on: true,
    off: null,
    list: [1, ['x'], {}],
  },
}

describe('写到一半的参数', () => {
  it('写完的参数读出来与 JSON 一样', () => {
    expect(partialJson(JSON.stringify(WHOLE))).toEqual(WHOLE)
    expect(partialJson(JSON.stringify(WHOLE, null, 2))).toEqual(WHOLE)
  })

  it('断在任何一处都读得出，里面的文字只增不改', () => {
    const text = JSON.stringify(WHOLE).replace('你', '\\u4f60')
    let last = ''
    for (let end = 0; end <= text.length; end += 1) {
      const read = partialJson(text.slice(0, end)) as { arguments?: { code?: string } } | null
      const code = read?.arguments?.code ?? ''
      expect(code.startsWith(last), text.slice(0, end)).toBe(true)
      last = code
    }
    expect(last).toBe(WHOLE.arguments.code)
  })

  it.each([
    ['', null],
    ['{', {}],
    ['{"a', {}],
    ['{"a":', {}],
    ['{"a":12', {}],
    ['{"a":12,', { a: 12 }],
    ['{"a":tru', {}],
    ['{"a":"x\\', { a: 'x' }],
    ['{"a":"x\\u4f', { a: 'x' }],
    ['{"a":"\\ud83d', { a: '' }],
    ['["x",[1', ['x', []]],
  ])('%s 读作已经说定的那一部分', (text, said) => {
    expect(partialJson(text)).toEqual(said)
  })

  it.each(['{"a":x,"b":1}', '{a:1}', '[}', '{"a" 1}', '{"a":1 "b"'])(
    '不是 JSON 的 %s 读到坏的那一处为止，不抛出',
    text => {
      expect(() => partialJson(text)).not.toThrow()
    },
  )
})

it.each(['{"__proto__":{"a":1},"b":2}', '{"__proto__":1}'])(
  '名叫 __proto__ 的键照样读得出：%s',
  text => {
    expect(JSON.stringify(partialJson(text))).toBe(text)
    expect(JSON.stringify(partialJson(`${text.slice(0, -1)},`))).toBe(text)
  },
)
