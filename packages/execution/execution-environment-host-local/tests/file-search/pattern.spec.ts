import { expect, it } from 'vitest'
import { compilePattern } from '../../src/file-search/pattern.ts'
import { hostFilesLimits } from '../../src/host-file-tree.ts'

const limits = hostFilesLimits()
const most = { length: limits.searchExpressionLength, size: limits.searchExpressionSize }

const lineOf = (text: string) => {
  const pattern = compilePattern({ by: 'text', text }, true, most)
  if (typeof pattern === 'string' || pattern.kind !== 'line') throw new Error('not about lines')
  return pattern
}

it('without the case, the place of a match is its place in the line as it is written', () => {
  const cases: [string, string, number][] = [
    ['needle', 'a NEEDLE', 2],
    ['needle', 'İİİ needle', 4],
    ['istanbul', 'x İstanbul', 2],
    ['ΟΔΟΣ', 'η οδοσα', 2],
    ['οδός', 'Η ΟΔΌΣ', 2],
    ['straße', 'die STRAẞE', 4],
    ['a.c', 'abc', -1],
  ]
  for (const [text, line, at] of cases) {
    expect([text, line, lineOf(text).find(line)]).toEqual([text, line, at])
    expect(lineOf(text).mayHold(line)).toBe(at >= 0)
  }
})

it('no letter is longer or shorter without its case, so no place moves', () => {
  const { find } = lineOf('needle')
  for (let code = 0; code <= 0x10ffff; code++) {
    if (code >= 0xd800 && code < 0xe000) continue
    const letter = String.fromCodePoint(code)
    if (find(`${letter}needle`) !== letter.length) expect.fail(code.toString(16))
  }
})
