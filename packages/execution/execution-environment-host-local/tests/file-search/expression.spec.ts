import fc from 'fast-check'
import { RE2JS } from 're2js'
import { expect, it } from 'vitest'
import { compileExpression, writtenSize } from '../../src/file-search/expression.ts'
import { hostFilesLimits } from '../../src/host-file-tree.ts'

const limits = hostFilesLimits()
const most = { length: limits.searchExpressionLength, size: limits.searchExpressionSize }
const judged = (regex: string) => {
  const compiled = compileExpression(regex, false, most)
  return typeof compiled === 'string' ? compiled : 'compiled'
}

it('refuses as too large what counts far, what is long, and what nests its counts', () => {
  const large = ['(.?){1000}[QZ]', '(.?){1000}'.repeat(5), '\\pL{1000}\\pL{1000}', 'x'.repeat(513)]
  for (const regex of [...large, '((a{10}){10}){10}b{99}', '(?:(?:.?){30}\\w){20}'])
    expect([regex, judged(regex)]).toEqual([regex, 'tooLarge'])
})

it('a count reaches over what writes nothing to the group before it, and is told so', () => {
  const group = `(${'a.'.repeat(240)})`
  for (const nothing of ['\\Q\\E', '(?i)', '(?s-i)', '(?)', '\\Q\\E(?i)\\Q\\E']) {
    expect(writtenSize(`${group}${nothing}{1000}`)).toBe(writtenSize(`${group}{1000}`))
    expect(judged(`${group}${nothing}{1000}`)).toBe('tooLarge')
  }
})

it('takes what people and agents write, also with counts and in many words', () => {
  const words = Array.from({ length: 40 }, (_, at) => `word${String(at)}`).join('|')
  for (const regex of [
    '^[0-9a-f]{40}$',
    '(\\d{1,3}\\.){3}\\d{1,3}',
    'export (default )?(async )?function \\w+',
    'import .{0,200} from',
    '[A-Za-z0-9+/]{100,}={0,2}',
    '\\x{4e00}\\p{Han}+[^\\]{}]{3}\\Q{1000}\\E',
    words,
    `\\b(${words})\\b`,
  ])
    expect([regex, judged(regex)]).toEqual([regex, 'compiled'])
})

it('tells what is not well written from what is too large', () => {
  for (const regex of ['', '(', '(?=a)', 'a{1001}', '[a', ')'])
    expect([regex, judged(regex)]).toEqual([regex, 'invalid'])
})

const nothing = fc.constantFrom('', '\\Q\\E', '(?i)', '(?s-i)', '(?)')
const atom = fc.oneof(
  fc.constantFrom('a', '.', '\\pL', '[^]x{9}]', '\\Qa{9}\\E', '\\x{61}', '\\b', '{'),
  nothing,
)
const { regex: anyRegex } = fc.letrec<{ regex: string }>(tie => ({
  regex: fc.oneof(
    { depthSize: 'medium' },
    atom,
    fc.array(tie('regex'), { maxLength: 4 }).map(parts => parts.join('')),
    fc.array(tie('regex'), { minLength: 1, maxLength: 4 }).map(parts => `(${parts.join('|')})`),
    fc
      .tuple(
        fc.constantFrom('(', '(?:', '(?i:', '(?P<n>', '(?<n>'),
        tie('regex'),
        nothing,
        fc.constantFrom('*', '+?', '?', '{0,3}', '{7}', '{2,}', '{40}?'),
      )
      .map(([open, inside, between, times]) => `${open}${inside})${between}${times}`),
  ),
}))

it('what an expression compiles to is never much larger than it was told to be before', () => {
  let compiled = 0
  fc.assert(
    fc.property(anyRegex, regex => {
      const told = writtenSize(regex)
      if (told > 20_000) return
      let size: number
      try {
        size = RE2JS.compile(regex, 0).programSize()
      } catch {
        return
      }
      compiled++
      expect(size).toBeLessThanOrEqual(3 * told + 3)
    }),
    { numRuns: 1000 },
  )
  expect(compiled).toBeGreaterThan(300)
})
