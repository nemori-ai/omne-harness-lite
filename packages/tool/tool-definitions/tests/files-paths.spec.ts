import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import { expect, it } from 'vitest'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { asRead, filesConstruction, filesFixture } from './fixtures/files.ts'
import { run, value } from './run-author.ts'

type Path = { readonly path: string }

function construction(cwd?: string) {
  const limits = filesConstruction()
  if (limits.kind !== 'object') throw new Error('object')
  return {
    kind: 'object',
    entries: [
      ...limits.entries,
      ...(cwd === undefined
        ? []
        : ([{ key: 'cwd', value: { kind: 'string', value: cwd } }] as const)),
    ],
  } as const
}

/** A host whose files live under `root`; the call works in `directory`, the root unless given. */
function hostLike(
  root: string,
  initial: Record<string, string>,
  separator = '/',
  directory: string | null = root,
) {
  const fixture = filesFixture(initial)
  const seen: string[] = []
  const absolute = (path: string) =>
    separator === '/' ? path.startsWith('/') : /^[A-Za-z]:\\/u.test(path)
  const inside = (path: string) => path === root || path.startsWith(root + separator)
  const gate = <T>(
    path: string,
    answer: () => Promise<FacilityResult<T>>,
  ): Promise<FacilityResult<T>> => {
    seen.push(path)
    if (!absolute(path))
      return Promise.resolve({ kind: 'rejected', requestId: 'host', reason: 'invalidInput' })
    if (!inside(path))
      return Promise.resolve({ kind: 'rejected', requestId: 'host', reason: 'notAuthorized' })
    return answer()
  }
  const files = fixture.environment.files
  const environment: FilesAuthorEnvironment = {
    ...(directory === null ? {} : { directory }),
    media: fixture.environment.media,
    files: {
      ...files,
      read: request => gate(request.path, () => files.read(request)),
      stat: request => gate(request.path, () => files.stat(request)),
      write: request => gate(request.path, () => files.write(request)),
      list: request =>
        gate(request.path, async () => {
          const listed = await files.list(request)
          if (listed.kind !== 'done') return listed
          const prefix = request.path + separator
          const entries = listed.value.entries
            .map(entry => ({ ...entry, name: `${separator}${entry.name}` }))
            .filter(entry => entry.name.startsWith(prefix))
            .map(entry => ({ ...entry, name: entry.name.slice(prefix.length) }))
          return { ...listed, value: { ...listed.value, entries } }
        }),
      move: request => {
        seen.push(request.target.path)
        return gate(request.path, () => files.move(request))
      },
      commitBatch: request => {
        seen.push(...request.entries.map((entry: Path) => entry.path))
        return files.commitBatch(request)
      },
    },
  }
  return { fixture, environment, seen }
}

it('lists "." as the working directory itself', async () => {
  const host = hostLike('/work', { '/work/qa-note.txt': 'note' })
  const author = value(createFilesAuthor(construction()))
  const text = await run(author, 'list', { path: '.' }, host.environment)
  expect(host.seen).toEqual(['/work'])
  expect(text).toMatch(/^done\n/u)
  expect(text).toContain('path="." resolved_path="/work"')
  expect(text).toContain('"qa-note.txt"	file')
})

it('reads a sub path under the working directory', async () => {
  const host = hostLike('/work', { '/work/sub/file.txt': 'inside' })
  const author = value(createFilesAuthor(construction()))
  const text = await run(author, 'read', { path: 'sub/file.txt' }, host.environment)
  expect(host.seen).toEqual(['/work/sub/file.txt'])
  expect(text).toMatch(/^done\n/u)
  expect(text.endsWith('\ninside')).toBe(true)
})

it('resolves a Windows working directory with Windows separators', async () => {
  const host = hostLike('C:\\work', { 'C:\\work\\sub\\file.txt': 'windows' }, '\\')
  const author = value(createFilesAuthor(construction()))
  const text = await run(author, 'read', { path: 'sub/file.txt' }, host.environment)
  expect(host.seen).toEqual(['C:\\work\\sub\\file.txt'])
  expect(text.endsWith('\nwindows')).toBe(true)
})

it('passes a path that leaves the workspace to the existing refusal', async () => {
  const host = hostLike('/work', { '/outside.txt': 'secret' })
  const author = value(createFilesAuthor(construction()))
  const text = await run(author, 'read', { path: '../outside.txt' }, host.environment)
  expect(host.seen).toEqual(['/outside.txt'])
  expect(text).toBe(
    'read did not run: this machine does not let the server read "../outside.txt" (/outside.txt): its permissions, a link that leads out, a second name of the file outside the workspace, or a workspace no longer open to this session. Nothing in this call changes that: take another way, or tell the person.',
  )
  expect(text).not.toContain('secret')
})

it('keeps absolute paths unchanged', async () => {
  const host = hostLike('/work', { '/work/a.txt': 'a', '/etc/passwd': 'root' })
  const author = value(createFilesAuthor(construction()))
  const inside = await run(author, 'read', { path: '/work/a.txt' }, host.environment)
  const outside = await run(author, 'read', { path: '/etc/passwd' }, host.environment)
  expect(host.seen).toEqual(['/work/a.txt', '/etc/passwd'])
  expect(inside).toContain('path="/work/a.txt" version=')
  expect(inside).not.toContain('resolved_path')
  expect(outside).toBe(
    'read did not run: this machine does not let the server read "/etc/passwd": its permissions, a link that leads out, a second name of the file outside the workspace, or a workspace no longer open to this session. Nothing in this call changes that: take another way, or tell the person.',
  )
})

it('takes the working directory of each call from its environment: two calls of one author work in two places', async () => {
  const author = value(createFilesAuthor(construction()))
  const blog = hostLike('/blog', { '/blog/readme.md': 'blog' })
  const shop = hostLike('/shop', { '/shop/readme.md': 'shop' })
  expect(
    (await run(author, 'read', { path: 'readme.md' }, blog.environment)).endsWith('\nblog'),
  ).toBe(true)
  expect(
    (await run(author, 'read', { path: 'readme.md' }, shop.environment)).endsWith('\nshop'),
  ).toBe(true)
  expect([blog.seen, shop.seen]).toEqual([['/blog/readme.md'], ['/shop/readme.md']])
})

it.each([
  ['no working directory', null],
  ['a working directory that is not an absolute path', 'work'],
])('with %s answers invalidInput and says an absolute path is needed', async (_name, directory) => {
  const host = hostLike('/work', { '/work/qa-note.txt': 'note' }, '/', directory)
  const author = value(createFilesAuthor(construction()))
  const text = await run(author, 'read', { path: 'qa-note.txt' }, host.environment)
  expect(host.seen).toEqual(['qa-note.txt'])
  expect(text).toBe(
    'read did not run: one thing to correct. path: it takes an absolute path, because this call has no working directory; you gave "qa-note.txt".',
  )
  const absolute = await run(author, 'read', { path: '/work/qa-note.txt' }, host.environment)
  expect(absolute).not.toContain('Use an absolute path.')
})

it('says why a call has no working directory where a relative path needs one', async () => {
  const host = hostLike('/work', { '/work/qa-note.txt': 'note' }, '/', null)
  const environment = { ...host.environment, noDirectory: 'shop, the main workspace, is offline' }
  const author = value(createFilesAuthor(construction()))
  const text = await run(author, 'read', { path: 'qa-note.txt' }, environment)
  expect(text).toBe(
    'read did not run: one thing to correct. path: it takes an absolute path, because this call has no working directory (shop, the main workspace, is offline); you gave "qa-note.txt".',
  )
  const absolute = await run(author, 'read', { path: '/work/qa-note.txt' }, environment)
  expect(absolute.endsWith('\nnote')).toBe(true)
})

it('resolves move targets and patch entries the same way', async () => {
  const host = hostLike('/work', { '/work/a.txt': 'old' })
  const author = value(createFilesAuthor(construction()))
  await run(author, 'move', { path: 'a.txt', target: 'b.txt' }, host.environment)
  await run(
    author,
    'patch',
    { edits: [{ path: 'a.txt', old_text: 'old', new_text: 'new' }] },
    host.environment,
  )
  expect(host.seen).toEqual([
    '/work/a.txt',
    '/work/b.txt',
    '/work/a.txt',
    '/work/a.txt',
    '/work/a.txt',
  ])
})

it('refuses a construction that names a directory: the directory belongs to the call', () => {
  expect(createFilesAuthor(construction('/work'))).toEqual({
    failure: { field: 'construction', reason: 'cwd: there is no such field here; leave it out' },
  })
})

const RELATIVE: readonly (readonly [string, Record<string, unknown>])[] = [
  ['read', {}],
  ['info', {}],
  ['write', { text: 'b', mode: 'replace' }],
  ['write', { text: 'b', mode: 'append' }],
  ['write', { path: 'sub/new.txt', text: 'b', mode: 'create' }],
  ['edit', { old_text: 'a', new_text: 'b' }],
  ['patch', { path: undefined, edits: [{ path: 'sub/a.txt', old_text: 'a', new_text: 'b' }] }],
  ['list', { path: 'sub' }],
  ['find', { path: 'sub', pattern: '*.txt' }],
  ['mkdir', { path: 'sub/made' }],
  ['delete', {}],
  ['move', { target: 'sub/there.txt' }],
  ['copy', { target: 'sub/there.txt' }],
]
it.each(RELATIVE)(
  'the receipt of %s says where each relative path is: %j',
  async (command, params) => {
    const host = hostLike('/work', { '/work/sub/a.txt': 'a' })
    const author = value(createFilesAuthor(construction()))
    const given = Object.fromEntries(
      Object.entries({ path: 'sub/a.txt', ...params }).filter(([, each]) => each !== undefined),
    )
    const text = await run(author, command, given, asRead(host.environment))
    const { path, target } = given
    if (path !== undefined)
      expect(text).toContain(
        `path=${JSON.stringify(path)} resolved_path=${JSON.stringify(`/work/${String(path)}`)}`,
      )
    else expect(text).toContain('confirmed published=["/work/sub/a.txt"]')
    if (target !== undefined)
      expect(text).toContain('target="sub/there.txt" resolved_target="/work/sub/there.txt"')
  },
)
