import { expect, it } from 'vitest'
import { filesInNews } from '../src/index.ts'
import { newsText, type NewsChange, type NewsFile } from '../src/others-changed-words.ts'

const file = (path: string, over: Partial<NewsFile> = {}): NewsFile => ({
  path,
  how: 'changed',
  from: null,
  version: null,
  lines: null,
  ...over,
})
const change = (files: readonly NewsFile[], over: Partial<NewsChange> = {}): NewsChange => ({
  id: 'c1',
  by: { kind: 'named', reference: 'session:s2', name: 'fees' },
  files,
  besides: { count: 0, first: [] },
  ...over,
})
const told = (...changes: readonly NewsChange[]) => newsText([{ name: null, changes }])

it('finds each file again, however it was changed, and none in the lines that are shown', () => {
  const lines = [
    {
      before: { start: 1, count: 1 },
      after: { start: 1, count: 1 },
      text: { removed: ['- old.ts, removed by hand.'], added: ['- new.ts, changed by hand'] },
    },
  ]
  const text = told(
    change([
      file('src/fee.ts', { lines }),
      file('src/a, b.ts', { how: 'removed' }),
      file('src/tax.ts', { how: 'moved', from: 'src/old-tax.ts' }),
      file('src/back.ts', { how: 'returned' }),
    ]),
  )
  expect(filesInNews(text)).toEqual([
    'src/fee.ts',
    'src/a, b.ts',
    'src/old-tax.ts',
    'src/tax.ts',
    'src/back.ts',
  ])
})

it('finds those that were only named: touched beside, and more than are told of', () => {
  const beside = { besides: { count: 5, first: ['docs/a.md', 'docs/b.md'] } }
  expect(filesInNews(told(change([file('src/fee.ts')], beside)))).toEqual([
    'src/fee.ts',
    'docs/a.md',
    'docs/b.md',
  ])
  const many = Array.from({ length: 150 }, (_, index) => file(`src/f${String(index)}.ts`))
  const found = filesInNews(told(change(many)))
  expect(found?.length).toBe(140)
  expect(found).not.toContain('and others')
})

it('is not asked of another reminder', () => {
  expect(filesInNews('- src/fee.ts, changed by the person you work for')).toBeNull()
})
