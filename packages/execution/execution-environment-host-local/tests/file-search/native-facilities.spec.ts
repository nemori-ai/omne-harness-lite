import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FacilityResult, FileRequest } from '@omne-harness/execution-environment-contract'
import type { OffsetPage } from '../../src/file-search/paged-tree.ts'
import { createHostFilesEngine, hostObjectToken } from '../../src/host-files.ts'
import { hostFilesLimits } from '../../src/host-file-tree.ts'
import { createMacosFiles } from '../../src/macos-files/facility.ts'
import { createMacosRootIdentity } from '../../src/macos-files/paths.ts'
import type * as Macos from '../../src/macos-files/protocol.ts'
import { createWindowsFiles } from '../../src/windows-files/facility.ts'
import type * as Windows from '../../src/windows-files/protocol.ts'
import { directory, done, join, link, put, reasons, request, standIn, type Tree } from './trees.ts'

/** The helpers of macOS and Windows are not run here: `standIn` answers their requests in the shape of their replies. */
type Asked = Pick<Windows.RunInput, 'operation' | 'offset' | 'limit'> &
  Readonly<{ named: string; rooted: boolean }>

const helped = vi.hoisted(() => ({
  root: '',
  answer: async (_asked: object): Promise<unknown> => 'unavailable',
}))

vi.mock('../../src/macos-files/transport.ts', () => ({
  filesHelper: async () => ({ kind: 'missing', missing: 'compile' }),
  invoke: (input: Macos.NativeInput) => helped.answer(input),
}))
vi.mock('../../src/windows-files/helper.ts', () => ({
  getWindowsFilesHelper: () => ({ request: (input: Windows.NativeInput) => helped.answer(input) }),
}))

const empty = { bytes: '', entries: [], next: -1, eof: false }

async function helper(input: Asked & Readonly<{ root: string; segments: readonly string[] }>) {
  const native = standIn(input.rooted)
  // The drive of the Windows helper is the directory of the test.
  const root = input.root.startsWith('/') ? input.root : helped.root
  const at: FileRequest<unknown> = {
    ...(await request(helped.root)),
    path: join(root, ...input.segments),
    named: { token: input.named },
  }
  const failure = (result: Exclude<FacilityResult<never>, { kind: 'done' }>) =>
    result.kind === 'rejected' ? result.reason : result.kind
  if (input.operation === 'list') {
    const page: OffsetPage | FacilityResult<never> = await native.page(at, input)
    if (page.kind !== 'page') return page.kind === 'done' ? 'unknown' : failure(page)
    const next = page.more ? input.offset + page.entries.length : -1
    return { ...empty, info: page.info, entries: page.entries, next, directory: at.path }
  }
  const content = await native.content(at, input.limit)
  if (content.kind !== 'content') return content.kind === 'done' ? 'unknown' : failure(content)
  const info = { token: input.named, version: '', size: 0, modified: 0, type: 'file', name: '' }
  return { ...empty, info, bytes: Buffer.from(content.bytes).toString('base64'), eof: content.eof }
}

const issue = (object: { token: string }) => ({ object, generation: '1' })
const limits = hostFilesLimits({ searchFileBytes: 50 })

const macos = (rooted: boolean, root: string): Tree =>
  createMacosFiles({
    rootIdentity: {
      read: rooted ? () => createMacosRootIdentity(root) : undefined,
      write: undefined,
    },
    limits,
    scope: rooted ? { read: root } : {},
    unbounded: createHostFilesEngine().facilityFor('unbounded'),
    prerequisite: async () => true,
    issue,
    objectOf: hostObjectToken,
  })
const windows = (): Tree =>
  createWindowsFiles({
    roots: { read: undefined, write: undefined },
    limits,
    scope: {},
    issue,
    objectOf: hostObjectToken,
  })

const FACILITIES = {
  'macOS below a root': {
    tree: (root: string) => macos(true, root),
    path: (root: string) => root,
    rooted: true,
  },
  'macOS without a root': {
    tree: (root: string) => macos(false, root),
    path: (root: string) => root,
    rooted: false,
  },
  Windows: { tree: windows, path: () => 'C:/', rooted: false },
}

beforeEach(async context => {
  context.skip(process.platform !== 'linux')
  helped.root = await directory()
  helped.answer = input => helper(input as Parameters<typeof helper>[0])
})

describe.each(Object.entries(FACILITIES))(
  'the files facility of %s, over a stand-in of its helper',
  (_, made) => {
    const path = () => made.path(helped.root)
    const asked = async () => ({ ...(await request(helped.root)), path: path() })
    const below = (name: string) => `${path().replace(/\/$/u, '')}/${name}`

    it('lists page by page by name', async () => {
      await put(helped.root, { b: '', a: '', c: null })
      const tree = made.tree(helped.root)
      const first = await tree.list({ ...(await asked()), limit: 2 })
      expect(done(first)).toMatchObject({
        entries: [{ name: 'a' }, { name: 'b', type: 'file' }],
        next: 'b',
      })
      const second = done(await tree.list({ ...(await asked()), limit: 2, after: 'b' }))
      expect(second).toMatchObject({ entries: [{ name: 'c', type: 'directory' }], skipped: [] })
      expect(second.next).toBeUndefined()
    })

    it('finds lines, goes on past what it cannot read, and tells why', async () => {
      await put(helped.root, {
        'a.txt': 'none\nneedle',
        'deep/b.txt': 'needle',
        'large.txt': 'x'.repeat(60),
        'shared.txt': 'needle',
      })
      await link(join(helped.root, 'shared.txt'), join(await directory(), 'second'))
      const search = { pattern: { by: 'text', text: 'needle' }, recursive: true } as const
      const found = done(await made.tree(helped.root).search({ ...(await asked()), ...search }))
      expect(found.hits.map(hit => [hit.path, hit.line?.number])).toEqual([
        [below('a.txt'), 2],
        [below('deep/b.txt'), 1],
        ...(made.rooted ? [] : [[below('shared.txt'), 1]]),
      ])
      expect(reasons(found.skipped, below('').slice(0, -1))).toEqual({
        tooLarge: ['large.txt'],
        ...(made.rooted && { shared: ['shared.txt'] }),
      })
      expect(found.end).toEqual({ kind: 'complete' })
    })

    it('answers what the helper answers for the start', async () => {
      helped.answer = async () => 'unsupported'
      const tree = made.tree(helped.root)
      const refused = { kind: 'rejected', reason: 'unsupported' }
      expect(await tree.list(await asked())).toMatchObject(refused)
      const search = { pattern: { by: 'name', glob: '*' }, recursive: true } as const
      expect(await tree.search({ ...(await asked()), ...search })).toMatchObject(refused)
      helped.answer = async () => 'unresolved'
      const nothing = { kind: 'rejected', reason: 'notFound' }
      expect(await tree.list(await asked())).toMatchObject(nothing)
      expect(await tree.search({ ...(await asked()), ...search })).toMatchObject(nothing)
    })
  },
)
