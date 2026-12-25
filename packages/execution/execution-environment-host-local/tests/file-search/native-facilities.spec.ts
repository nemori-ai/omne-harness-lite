import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FacilityResult, FileRequest } from '@omne-harness/execution-environment-contract'
import type { OffsetPage } from '../../src/file-search/paged-tree.ts'
import { hostObjectToken } from '../../src/host-files.ts'
import { hostFilesLimits } from '../../src/host-file-tree.ts'
import { createWindowsFiles } from '../../src/windows-files/facility.ts'
import type * as Windows from '../../src/windows-files/protocol.ts'
import { directory, done, join, link, put, reasons, request, standIn, type Tree } from './trees.ts'

/** The helper of Windows is not run here: `standIn` answers its requests in the shape of its replies. */
type Asked = Pick<Windows.RunInput, 'operation' | 'offset' | 'limit'> &
  Readonly<{ named: string; rooted: boolean }>

const helped = vi.hoisted(() => ({
  root: '',
  answer: async (_asked: object): Promise<unknown> => 'unavailable',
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

const windows = (): Tree =>
  createWindowsFiles({
    roots: { read: undefined, write: undefined },
    limits,
    scope: {},
    issue,
    objectOf: hostObjectToken,
  })

beforeEach(async context => {
  context.skip(process.platform === 'win32')
  helped.root = await directory()
  helped.answer = input => helper(input as Parameters<typeof helper>[0])
})

describe('the files facility of Windows, over a stand-in of its helper', () => {
  const path = () => 'C:/'
  const asked = async () => ({ ...(await request(helped.root)), path: path() })
  const below = (name: string) => `${path().replace(/\/$/u, '')}/${name}`

  it('lists page by page by name', async () => {
    await put(helped.root, { b: '', a: '', c: null })
    const tree = windows()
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
    const found = done(await windows().search({ ...(await asked()), ...search }))
    expect(found.hits.map(hit => [hit.path, hit.line?.number])).toEqual([
      [below('a.txt'), 2],
      [below('deep/b.txt'), 1],
      [below('shared.txt'), 1],
    ])
    expect(reasons(found.skipped, below('').slice(0, -1))).toEqual({
      tooLarge: ['large.txt'],
    })
    expect(found.end).toEqual({ kind: 'complete' })
  })

  it('answers what the helper answers for the start', async () => {
    helped.answer = async () => 'unsupported'
    const tree = windows()
    const refused = { kind: 'rejected', reason: 'unsupported' }
    expect(await tree.list(await asked())).toMatchObject(refused)
    const search = { pattern: { by: 'name', glob: '*' }, recursive: true } as const
    expect(await tree.search({ ...(await asked()), ...search })).toMatchObject(refused)
    helped.answer = async () => 'unresolved'
    const nothing = { kind: 'rejected', reason: 'notFound' }
    expect(await tree.list(await asked())).toMatchObject(nothing)
    expect(await tree.search({ ...(await asked()), ...search })).toMatchObject(nothing)
  })
})
