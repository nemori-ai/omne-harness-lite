// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { filesOf, filesSaid, type PlacesOfSession } from '../src/model/file-target.ts'
import { FilesCall } from '../src/view/files-call.tsx'

afterEach(cleanup)

const at = (name: string, directory: string) => ({
  name,
  standing: { kind: 'usable', directory },
})
const attached = (...places: readonly ReturnType<typeof at>[]): PlacesOfSession => ({
  kind: 'attached',
  places,
})
const SHOP = at('shop', '/work/shop')
const DOCS = at('docs-site', '/work/docs-site')
const call = (command: string, params: object) => ({ command, intent: '改', params })

describe('the files a call of Files is on', () => {
  it.each([
    [
      'as they were written, before a result',
      call('read', { path: 'src/a.ts' }),
      null,
      ['src/a.ts'],
    ],
    [
      'where the result says it is',
      call('read', { path: 'src/a.ts' }),
      'done Files read path="src/a.ts" resolved_path="/work/shop/src/a.ts" version="v1"\ntext resolved_path="/no"',
      ['/work/shop/src/a.ts'],
    ],
    [
      'where the result says it is, not where its text says another is',
      call('read', { path: '/w/a.ts' }),
      'done Files read path="/w/a.ts" version="v1"\nsee path="b" resolved_path="/no"',
      ['/w/a.ts'],
    ],
    [
      'both ends of a move, where they are',
      call('move', { path: 'a', target: 'b' }),
      'done request="r"\npath="a" resolved_path="/w/a" target="b" resolved_target="/w/b" source={}',
      ['/w/a', '/w/b'],
    ],
    ['both ends of a move', call('move', { path: '/a', target: '/b' }), null, ['/a', '/b']],
    [
      'each file of a patch once, where it was published',
      call('patch', { edits: [{ path: 'a' }, { path: 'a' }, { path: 'b' }] }),
      'done batch="b1"\nconfirmed published=["/w/a","/w/b"]',
      ['/w/a', '/w/b'],
    ],
    [
      'those of a patch that failed as written',
      call('patch', { edits: [{ path: 'a' }, { path: 'a' }, { path: 'b' }] }),
      'refused',
      ['a', 'b'],
    ],
    ['none where it names none', call('open', { ref: {} }), null, []],
    ['none of arguments that were not read', 'text', null, []],
  ])('%s', (_name, given, result, files) => {
    expect(filesOf(given, result)).toEqual(files)
  })

  it.each([
    [
      'of several, with the name of its workspace',
      '/work/docs-site/a.md',
      attached(SHOP, DOCS),
      'docs-site · a.md',
    ],
    ['of the only one, by its path in it', '/work/shop/src/a.ts', attached(SHOP), 'src/a.ts'],
    ['the workspace itself', '/work/shop', attached(SHOP, DOCS), 'shop'],
    [
      'beside one of a like name',
      '/work/shop-old/a.ts',
      attached(SHOP, DOCS),
      '/work/shop-old/a.ts',
    ],
    [
      'in one inside another',
      '/work/shop/web/a.ts',
      attached(SHOP, at('web', '/work/shop/web')),
      'web · a.ts',
    ],
    [
      'on Windows',
      'C:\\work\\shop\\a.ts',
      attached(at('shop', 'C:\\work\\shop'), DOCS),
      'shop · a.ts',
    ],
    ['not known where: as it was written', 'src/a.ts', attached(SHOP, DOCS), 'src/a.ts'],
    ['while nothing is attached', '/work/shop/a.ts', { kind: 'none' } as const, '/work/shop/a.ts'],
  ])('a file %s', (_name, path, places, said) => {
    expect(filesSaid([path], places)).toBe(said)
  })

  it('many are counted', () => {
    expect(filesSaid(['a', 'b', 'c'], { kind: 'none' })).toBe('a、b 等 3 个文件')
  })
})

it('the row says it folded too, and again once what is attached is known', () => {
  let now: PlacesOfSession = { kind: 'unread' }
  const listeners = new Set<() => void>()
  const reader = {
    read: () => now,
    subscribe: (_tenant: string, _session: string, listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  const places = { get: () => reader, subscribe: () => () => undefined }
  const subject = {
    session: 'ses_a',
    call: 'call_1',
    name: 'Files',
    arguments: call('write', { path: '/work/docs-site/a.md' }),
    state: 'completed',
    result: null,
  }
  const drawn = (given: typeof subject) =>
    render(<FilesCall places={places} tenant="t" subject={given} generic={() => '过程行'} />)
  const { container } = drawn(subject)
  // The line itself says the path as it was given.
  expect(container.textContent).toBe('过程行')
  act(() => {
    now = attached(SHOP, DOCS)
    for (const listener of listeners) listener()
  })
  expect(container.textContent).toBe('过程行docs-site · a.md')
  expect(container.querySelector('p')?.title).toBe('/work/docs-site/a.md')
  cleanup()
  expect(drawn({ ...subject, arguments: call('open', {}) as never }).container.textContent).toBe(
    '过程行',
  )
})
