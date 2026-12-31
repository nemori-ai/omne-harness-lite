import { expect, it } from 'vitest'
import { splitName } from '../src/view/names.ts'

it.each([
  ['main', '主循环'],
  ['chat', '对话'],
  ['decide', '判断'],
  ['generate', '生成'],
  ['embed', '向量'],
  ['rerank', '重排'],
])('names what a call was for in words a person reads: %s', (purpose, name) => {
  expect(splitName('purpose', purpose)).toBe(name)
})

it('keeps the name of a purpose it has no words for', () => {
  expect(splitName('purpose', 'of-another-module')).toBe('of-another-module')
})
