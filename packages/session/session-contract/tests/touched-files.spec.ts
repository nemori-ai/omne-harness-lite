import { expect, it } from 'vitest'
import {
  TOUCHED_FILES,
  touchedFilesAfter,
  type FileTouch,
  type TouchedFile,
} from '../src/touched-files.ts'

const place = { workspace: 'wsp_1', instance: 'wsi_1' }
const stamp = (modifiedMs: number) => ({ sizeBytes: 1, modifiedMs })
const seen = (path: string, version: string | null, modifiedMs = 1): FileTouch => ({
  kind: 'seen',
  path,
  version,
  stamp: stamp(modifiedMs),
})
const after = (...calls: readonly (readonly FileTouch[])[]) =>
  calls.reduce<readonly TouchedFile[]>(
    (held, files) => touchedFilesAfter(held, { ...place, files }),
    [],
  )
const known = (path: string, version: string | null, modifiedMs = 1) => ({
  ...place,
  path,
  version,
  stamp: stamp(modifiedMs),
})

it('keeps each file once, as it was the last time, the last touched last', () => {
  expect(after([seen('a', 'v1'), seen('b', 'v1')], [seen('a', 'v2', 2)])).toEqual([
    known('b', 'v1'),
    known('a', 'v2', 2),
  ])
})

it('still knows the version when a part is read of a file that is as it was, and not when it changed', () => {
  expect(after([seen('a', 'v1')], [seen('a', null)])).toEqual([known('a', 'v1')])
  expect(after([seen('a', 'v1')], [seen('a', null, 2)])).toEqual([known('a', null, 2)])
  const unstamped = { ...seen('a', null), stamp: null } as FileTouch
  expect(after([seen('a', 'v1')], [unstamped])).toEqual([{ ...known('a', null), stamp: null }])
})

it('goes along with a file or a directory that is moved, and forgets what is removed', () => {
  const start = [seen('src/a', 'a'), seen('src/b', 'b'), seen('srcs', 's'), seen('c', 'c')]
  const move = (from: string, path: string, isDirectory: boolean): FileTouch => ({
    kind: 'moved',
    from,
    path,
    isDirectory,
    version: null,
    stamp: stamp(isDirectory ? 9 : 1),
  })
  expect(after(start, [move('src', 'lib', true), move('c', 'd', false)])).toEqual([
    known('srcs', 's'),
    known('lib/a', 'a'),
    known('lib/b', 'b'),
    known('d', 'c'),
  ])
  const gone = (path: string, isDirectory: boolean): FileTouch => ({
    kind: 'gone',
    path,
    isDirectory,
  })
  expect(after(start, [gone('src', true), gone('c', false)])).toEqual([known('srcs', 's')])
})

it('keeps the files of two instances apart', () => {
  const one = after([seen('a', 'v1')])
  const other = { workspace: 'wsp_1', instance: 'wsi_2' }
  const both = touchedFilesAfter(one, {
    ...other,
    files: [seen('a', 'v2'), { kind: 'gone', path: 'b', isDirectory: true }],
  })
  expect(both).toEqual([known('a', 'v1'), { ...known('a', 'v2'), ...other }])
})

it('forgets the ones touched first past the most it keeps', () => {
  const many = Array.from({ length: TOUCHED_FILES + 2 }, (_, index) => seen(`${index}`, 'v'))
  const kept = after(many)
  expect(kept).toHaveLength(TOUCHED_FILES)
  expect(kept[0]?.path).toBe('2')
})
