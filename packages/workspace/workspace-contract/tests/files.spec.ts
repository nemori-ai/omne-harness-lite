import { expect, it } from 'vitest'
import { pathBelow, pathSegments, relativePath, ROOT_PATH } from '@omne-harness/workspace-contract'

it.each(['.', 'a', 'a/b.txt', '.omne', '...', 'a b/中文.md', 'a\\b', '.git/config'])(
  '%j is a path below the root',
  text => {
    expect(relativePath(text)).toBe(text)
  },
)

it.each([
  '',
  '/',
  '/a',
  'a/',
  'a//b',
  '..',
  '../a',
  'a/../b',
  'a/..',
  './a',
  'a/.',
  'a\0b',
  null,
  7,
])('%j is none', text => {
  expect(relativePath(text)).toBeNull()
})

it('takes a path apart and puts it together again, the root being no segment', () => {
  for (const text of ['a', 'a/b', 'a/b/c.txt']) {
    const path = relativePath(text)!
    expect(pathSegments(path).reduce(pathBelow, ROOT_PATH)).toBe(path)
  }
  expect(pathSegments(ROOT_PATH)).toEqual([])
})
