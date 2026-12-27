import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { FileMerger } from '@omne-harness/workspace-contract'
import { createGitCopies } from '@omne-harness/workspace-copies-git'
import { mergedText, scratch, span, versions } from './scratch.ts'

let place: Awaited<ReturnType<typeof scratch>>
let copies: FileMerger

beforeAll(async () => {
  place = await scratch()
  copies = createGitCopies({ scratchDirectory: join(place.base, 'merging') })
})

afterAll(() => place.clear())

const merge = (base: string, left: string, right: string) =>
  copies.mergeFile(versions(base, left, right))

it('puts the changes of both sides together and tells which side each came from, and where it stands', async () => {
  const merged = await merge('1\n2\n3\n4\n5\n6\n', '1\ntwo\n2b\n3\n4\n5\n6\n', '1\n2\n3\n5\nsix\n')
  expect(mergedText(merged)).toBe('1\ntwo\n2b\n3\n5\nsix\n')
  expect(merged).toMatchObject({
    kind: 'merged',
    changes: [
      { by: 'left', base: span(1, 1), left: span(1, 2), right: span(1, 1), merged: span(1, 2) },
      { by: 'right', base: span(3, 1), left: span(4, 1), right: span(3, 0), merged: span(4, 0) },
      { by: 'right', base: span(5, 1), left: span(6, 1), right: span(4, 1), merged: span(5, 1) },
    ],
  })
})

it('takes the same change made on both sides once', async () => {
  const merged = await merge('1\n2\n3\n', '1\ntwo\n3\n', '1\ntwo\n3\n')
  expect(merged).toEqual({
    kind: 'merged',
    content: new TextEncoder().encode('1\ntwo\n3\n'),
    changes: [
      { by: 'both', base: span(1, 1), left: span(1, 1), right: span(1, 1), merged: span(1, 1) },
    ],
  })
})

it.each([
  ['the same line', '1\n2\n3\n', '1\nleft\n3\n', '1\nright\n3\n', span(1, 1), span(1, 1)],
  [
    'lines next to each other',
    '1\n2\n3\n',
    '1\nleft\n3\n',
    '1\n2\nright\n',
    span(1, 2),
    span(1, 2),
  ],
  ['a line one side removed', '1\n2\n3\n', '1\n3\n', '1\nright\n3\n', span(1, 0), span(1, 1)],
  [
    'the same place between two lines',
    '1\n2\n',
    '1\nl\n2\n',
    '1\nr\nr\n2\n',
    span(1, 1),
    span(1, 2),
  ],
])('tells where both sides changed %s', async (_, base, left, right, inLeft, inRight) => {
  expect(await merge(base, left, right)).toMatchObject({
    kind: 'overlapping',
    overlaps: [{ left: inLeft, right: inRight }],
    changes: [],
  })
})

it('tells the changes that do not overlap beside those that do', async () => {
  const overlapping = await merge('1\n2\n3\n4\n5\n', 'one\n2\n3\n4\nl\n', '1\n2\n3\n4\nr\n')
  expect(overlapping).toEqual({
    kind: 'overlapping',
    overlaps: [{ base: span(4, 1), left: span(4, 1), right: span(4, 1) }],
    changes: [{ by: 'left', base: span(0, 1), left: span(0, 1), right: span(0, 1) }],
  })
})

it('leaves the ends of lines and a missing last one as they are', async () => {
  expect(mergedText(await merge('a\r\nb\nc\r\nd', 'A\r\nb\nc\r\nd', 'a\r\nb\nc\r\nD'))).toBe(
    'A\r\nb\nc\r\nD',
  )
  expect(mergedText(await merge('', 'new', ''))).toBe('new')
  expect(mergedText(await merge('all\n', '', 'all\n'))).toBe('')
})

it('merges a content without lines only when one side changed it', async () => {
  expect(mergedText(await merge('\0a', '\0a', '\0b'))).toBe('\0b')
  expect(await merge('\0a', '\0l', '\0r')).toEqual({ kind: 'not-lines' })
})

it('is not misled by a content that looks like a conflict or like a stream of commands', async () => {
  const marks = '<<<<<<< left\nx\n=======\ny\n>>>>>>> right\n@@ -1 +1 @@\ndata 3\ncommit x\n'
  expect(mergedText(await merge(marks, `top\n${marks}`, `${marks}end\n`))).toBe(
    `top\n${marks}end\n`,
  )
})

it('takes a carriage return within a line for a part of it, whatever follows', async () => {
  const line = 'x\r@@ -4 +4 @@'
  expect(mergedText(await merge('1\n2\n3\n', `${line}\n2\n3\n`, '1\n2\nthree\n'))).toBe(
    `${line}\n2\nthree\n`,
  )
  expect(await merge('1\n2\n', `${line}\n2\n`, 'r\n2\n')).toMatchObject({
    kind: 'overlapping',
    overlaps: [{ base: span(0, 1) }],
    changes: [],
  })
})

it('says that a content too large for it cannot be merged, and does not hold it up', async () => {
  const large = new Uint8Array(32 * 1024 * 1024 + 1)
  const { base, right } = versions('1\n', '', '2\n')
  expect(await copies.mergeFile({ base, left: large, right })).toEqual({
    kind: 'unsupported',
    reason: 'Merging takes files of 33554432 bytes at most; this one has 33554433.',
  })
})

it('leaves nothing behind of what it merged', async () => {
  await merge('1\n', '2\n', '3\n')
  expect(await readdir(join(place.base, 'merging'))).toEqual([])
})
