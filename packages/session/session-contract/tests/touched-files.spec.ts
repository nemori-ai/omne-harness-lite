import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { evidence, ordinaryInput } from '@omne-harness/session-contract/testing'
import { reduce, type CommittedBatch } from '../src/index.ts'
import { encodeEntry } from '../src/entries.ts'
import {
  shownFilesAfter,
  TOUCHED_FILES,
  touchedFilesAfter,
  type FileTouch,
  type TouchedFile,
} from '../src/touched-files.ts'
import { initializationScenario } from './initialization-scenario.ts'

const ORIGIN = { owner: 'session', via: 'intake', source: evidence('o') }

const place = { workspace: 'wsp_1', instance: 'wsi_1' }
const stamp = (modifiedMs: number) => ({ sizeBytes: 1, modifiedMs })
const seen = (atMs: number, path: string, version: string | null, modifiedMs = 1): FileTouch => ({
  kind: 'seen',
  atMs,
  path,
  version,
  stamp: stamp(modifiedMs),
})
const gone = (atMs: number, path: string, isDirectory = false): FileTouch => ({
  kind: 'gone',
  atMs,
  path,
  isDirectory,
})
const moved = (atMs: number, from: string, path: string, isDirectory = false): FileTouch => ({
  kind: 'moved',
  atMs,
  from,
  path,
  isDirectory,
  version: null,
  stamp: stamp(isDirectory ? 9 : 1),
})
const after = (...calls: readonly (readonly FileTouch[])[]) =>
  calls
    .reduce<readonly TouchedFile[]>(
      (held, files) => touchedFilesAfter(held, { ...place, files }),
      [],
    )
    .map(({ sinceMs: _since, ...file }) => file as TouchedFile)
const known = (...of: Parameters<typeof seen>) => ({ ...place, ...seen(...of) })
const lost = (...of: Parameters<typeof gone>) => ({ ...place, ...gone(...of) })
const seenIn = (files: readonly TouchedFile[]) => files.filter(file => file.kind === 'seen')

it('keeps each file once, as it was the last time, the last touched last', () => {
  expect(after([seen(1, 'a', 'v1'), seen(2, 'b', 'v1')], [seen(3, 'a', 'v2', 2)])).toEqual([
    known(2, 'b', 'v1'),
    known(3, 'a', 'v2', 2),
  ])
})

it('still knows the version when a part is read of a file that is as it was, and not when it changed', () => {
  expect(after([seen(1, 'a', 'v1')], [seen(2, 'a', null)])).toEqual([known(2, 'a', 'v1')])
  expect(after([seen(1, 'a', 'v1')], [seen(2, 'a', null, 2)])).toEqual([known(2, 'a', null, 2)])
  const unstamped = { ...seen(2, 'a', null), stamp: null } as FileTouch
  expect(after([seen(1, 'a', 'v1')], [unstamped])).toEqual([
    { ...known(2, 'a', null), stamp: null },
  ])
  expect(after([seen(2, 'a', null)], [seen(1, 'a', 'v1')])).toEqual([known(2, 'a', 'v1')])
})

it('goes along with a file or a directory that is moved, and forgets what is removed', () => {
  const start = [
    seen(1, 'src/a', 'a'),
    seen(2, 'src/b', 'b'),
    seen(3, 'srcs', 's'),
    seen(4, 'c', 'c'),
  ]
  expect(after(start, [moved(5, 'src', 'lib', true), moved(6, 'c', 'd')])).toEqual([
    known(3, 'srcs', 's'),
    lost(5, 'src', true),
    known(5, 'lib/a', 'a'),
    known(5, 'lib/b', 'b'),
    lost(6, 'c'),
    known(6, 'd', 'c'),
  ])
  expect(after(start, [gone(5, 'src', true), gone(6, 'c')])).toEqual([
    known(3, 'srcs', 's'),
    lost(5, 'src', true),
    lost(6, 'c'),
  ])
})

it.each([
  [
    'a version read before is not put over the one read since',
    seen(1, 'a', 'old', 1),
    seen(2, 'a', 'new', 2),
  ],
  ['a file read before it was removed does not come back', seen(1, 'a', 'v'), gone(2, 'a')],
  ['a file made again after its removal stays', gone(1, 'a'), seen(2, 'a', 'v')],
  [
    'a file read before its directory was removed does not come back',
    seen(1, 'src/deep/a', 'v'),
    gone(2, 'src', true),
  ],
  ['a file made in a directory made again stays', gone(1, 'src', true), seen(2, 'src/a', 'v')],
  ['a file made again where one was moved away stays', moved(1, 'a', 'b'), seen(2, 'a', 'v')],
  ['a file removed where it was moved to does not come back', moved(1, 'a', 'b'), gone(2, 'b')],
  [
    'a file made again in a directory that was moved away stays',
    moved(1, 'src', 'lib', true),
    seen(2, 'src/a', 'v'),
  ],
])('%s, whichever is told first', (_, earlier, later) => {
  const inOrder = after([earlier], [later])
  const paths = (files: readonly TouchedFile[]) => files.map(file => [file.kind, file.path]).sort()
  expect(paths(after([later], [earlier]))).toEqual(paths(inOrder))
  const last = (files: readonly TouchedFile[]) => files.find(file => file.path === later.path)
  expect(last(after([later], [earlier]))).toEqual(last(inOrder))
})

it('tells the same of what each file is, in whichever order calls that read, wrote and removed are told', () => {
  const touch = fc.record({
    path: fc.constantFrom('a', 'd/a', 'd/b', 'd/e/a'),
    kind: fc.constantFrom('seen', 'seen', 'gone', 'directory'),
  })
  fc.assert(
    fc.property(
      fc.array(touch, { maxLength: 8 }).chain(given => {
        const touches = given.map(({ path, kind }, index) =>
          kind === 'seen'
            ? seen(index, path, `v${index}`, index)
            : gone(
                index,
                kind === 'gone' ? path : path.includes('e') ? 'd/e' : 'd',
                kind !== 'gone',
              ),
        )
        return fc.tuple(
          fc.constant(touches),
          fc.shuffledSubarray(touches, { minLength: touches.length }),
        )
      }),
      ([touches, told]) => {
        const one = seenIn(after(...touches.map(each => [each])))
        expect(seenIn(after(...told.map(each => [each])))).toEqual(one)
      },
    ),
  )
})

it('keeps the files of two instances apart', () => {
  const one = after([seen(1, 'a', 'v1')])
  const other = { workspace: 'wsp_1', instance: 'wsi_2' }
  const both = touchedFilesAfter(one, {
    ...other,
    files: [seen(2, 'a', 'v2'), gone(3, 'b', true)],
  })
  expect(both).toEqual([
    known(1, 'a', 'v1'),
    { ...known(2, 'a', 'v2'), ...other },
    { ...lost(3, 'b', true), ...other },
  ])
})

it('forgets the ones touched first past the most it keeps, and does not take them back', () => {
  const many = Array.from({ length: TOUCHED_FILES + 2 }, (_, index) => seen(index, `${index}`, 'v'))
  const kept = after(many, [seen(0, 'old', 'v')])
  expect(kept).toHaveLength(TOUCHED_FILES)
  expect(kept[0]?.path).toBe('2')
})

describe('a file of which a person showed a part', () => {
  const shown = (atMs: number, path: string, version: string | null) => ({
    ...place,
    path,
    atMs,
    version,
  })

  it('counts as read then, at the version it had, where it was not read before', () => {
    const files = after([seen(1, 'a', 'v1')])
    expect(shownFilesAfter(files, [shown(5, 'b', 'v3')])).toEqual([
      known(1, 'a', 'v1'),
      { ...known(5, 'b', 'v3'), stamp: null },
    ])
  })

  it('stays what was read of it before: what others changed since then is still to be told', () => {
    const files = after([seen(1, 'a', 'v1')])
    expect(shownFilesAfter(files, [shown(5, 'a', 'v2')])).toEqual(files)
  })

  it('counts as nothing where its version is not known, or it was taken away since', () => {
    expect(shownFilesAfter([], [shown(5, 'a', null)])).toEqual([])
    const files = after([gone(6, 'a')])
    expect(shownFilesAfter(files, [shown(5, 'a', 'v1')])).toEqual(files)
    expect(shownFilesAfter(files, [shown(7, 'a', 'v1')])).toMatchObject([
      { path: 'a', kind: 'seen', version: 'v1' },
    ])
  })

  it('is kept with the message that showed it; words that showed none leave what is known as it was', () => {
    const before = initializationScenario().preview()
    const said = (mentions: readonly object[] | undefined) => {
      const revision = String(BigInt(before.revision) + 1n) as CommittedBatch['revision']
      const { message } = ordinaryInput('look')
      const entry = encodeEntry(
        {
          kind: 'message.user',
          message,
          source: evidence('login'),
          admission: null,
          consumption: null,
          participation: null,
          ...(mentions !== undefined && { mentions }),
        } as never,
        ORIGIN,
      )
      const row = { ...entry, id: `${revision}/0`, revision, schema: before.interpreter }
      const found = reduce(before, { revision, entries: [row] } as never)
      if (found.kind !== 'reduced') throw new Error(found.diagnostic)
      return found.snapshot.touchedFiles
    }
    const { version, ...shownFile } = shown(5, 'a', 'v1')
    expect(said([{ version, shownFile }, { version: 'v2' }])).toMatchObject([
      { path: 'a', kind: 'seen', version: 'v1' },
    ])
    expect(said([{ version: 'v2' }])).toBe(before.touchedFiles)
    expect(said(undefined)).toBe(before.touchedFiles)
  })
})
