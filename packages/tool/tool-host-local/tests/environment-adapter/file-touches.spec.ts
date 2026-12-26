import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import {
  originRef,
  type EnvironmentFacilities,
  type EnvironmentLease,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import { createHostFiles, hostObjectToken } from '@omne-harness/execution-environment-host-local'
import { FILE_TOUCH_LIMIT, isToolFileTouches } from '@omne-harness/tool-contract/provider'
import { createAuthorEnvironment } from '../../src/author-environment.ts'
import { COMPARED_BYTES } from '../../src/known-contents.ts'
import { createFileTouches, fileTouchesOf, rememberFileTouches } from '../../src/file-touches.ts'
import { callId, principalA, tenantA } from '../coordinator-values.ts'

let base: string
let root: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'file-touches-')))
  root = join(base, 'shop')
  await mkdir(join(root, 'src'), { recursive: true })
  await writeFile(join(root, 'src/cart.ts'), 'one\ntwo\n')
})

afterEach(() => rm(base, { recursive: true, force: true }))

const workspace = (() => {
  const parsed = workspaceCodec.parse('wsp_00000000000000000000000001')
  if (!parsed.ok) throw new Error('invalid workspace')
  return parsed.value
})()

const instance = (path: string, name: string) => ({
  path,
  workspace: { id: workspace, instance: name, root: path },
})

function call(
  scope: FilesScope = { read: root, write: root },
  isAttached = true,
  around: (files: EnvironmentFacilities['files']) => EnvironmentFacilities['files'] = files =>
    files,
) {
  const setAside = {
    tenant: tenantA,
    stateDirectory: base,
    retainedBytes: 1_000_000,
    keepMs: 1_000_000,
  }
  const files = around(createHostFiles(scope, undefined, setAside))
  const facilities: Partial<EnvironmentFacilities> = { files }
  const lease = {
    placement: { binding: { kind: 'host_machine' } },
    facility: key => facilities[key],
  } as EnvironmentLease
  const attached = instance(root, 'wsi_1')
  return createAuthorEnvironment({
    access: { principal: principalA, tenant: tenantA, call: callId('file-touches') },
    origin: originRef('test'),
    lease,
    naming: {
      name: async ({ role, path }) =>
        succeed(await hostObjectToken(role === 'object' ? path : dirname(path))),
    },
    facts: { system: 'linux', release: 't', architecture: 'x', facilities: ['files'] },
    media: () => undefined,
    observe: { files: true },
    directory: {
      path: root,
      roots: isAttached ? [attached] : [],
      files: scope,
    },
  })
}

const by = (...directories: string[]) => ({ directories, isOne: directories.length === 1 })
const text = (value: string) => new TextEncoder().encode(value)
const sha = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const at = (path: string) => join(root, path)
const stampOf = async (path: string) => {
  const { size, mtimeMs } = await stat(at(path), { bigint: true })
  return { sizeBytes: Number(size), modifiedMs: Number(mtimeMs) }
}
const span = (start: number, count: number) => ({ start, count })

/** Without the times, which are told apart below. */
function filesOf(environment: unknown) {
  const told = fileTouchesOf(environment)
  if (told !== undefined) expect(isToolFileTouches(told)).toBe(true)
  return told?.instances.flatMap(({ files }) => files.map(({ atMs: _atMs, ...file }) => file))
}

it('tells what was read, with its version when all of it was, and as it was then', async () => {
  const own = call()
  const part = { path: at('src/cart.ts'), limitBytes: 4 }
  await own.files.read({ ...part, offsetBytes: 4 })
  const seen = { kind: 'read', path: 'src/cart.ts', stamp: await stampOf('src/cart.ts') }
  expect(filesOf(own)).toEqual([{ ...seen, version: null }])
  await own.files.read({ ...part, offsetBytes: 0 })
  await own.files.read({ ...part, offsetBytes: 4 })
  expect(filesOf(own)).toEqual([{ ...seen, version: sha('one\ntwo\n') }])
  expect(fileTouchesOf(own)).toMatchObject({ instances: [{ instance: 'wsi_1' }], isWhole: true })
})

it('tells what was written over what, and which lines, whether it was read before or not', async () => {
  const own = call()
  const path = at('src/cart.ts')
  await own.files.read({ path })
  const expected = { digest: sha('one\ntwo\n') as `sha256:${string}` }
  await own.files.write({ path, bytes: text('one\n2\n'), mode: 'replace', expected })
  await own.files.write({ path, bytes: text('one\n2\n3\n'), mode: 'replace' })
  const place = (before: object, after: object, removed: string[], added: string[]) => ({
    places: [{ before, after, text: { removed, added } }],
    more: 0,
  })
  expect(filesOf(own)?.slice(-2)).toEqual([
    {
      kind: 'written',
      path: 'src/cart.ts',
      before: sha('one\ntwo\n'),
      version: sha('one\n2\n'),
      stamp: expect.anything() as unknown,
      lines: place(span(1, 1), span(1, 1), ['two'], ['2']),
    },
    {
      kind: 'written',
      path: 'src/cart.ts',
      before: sha('one\n2\n'),
      version: sha('one\n2\n3\n'),
      stamp: await stampOf('src/cart.ts'),
      lines: place(span(2, 0), span(2, 1), [], ['3']),
    },
  ])
})

it('tells of a new file, of each file of a batch, and of none that was refused', async () => {
  const own = call()
  await own.files.write({ path: at('new.md'), bytes: text('new\n'), mode: 'create' })
  await own.files.write({ path: at('new.md'), bytes: text('again\n'), mode: 'create' })
  await own.files.commitBatch({
    entries: [
      {
        path: at('src/cart.ts'),
        bytes: text('1\n'),
        expected: { digest: sha('one\ntwo\n') as `sha256:${string}` },
      },
      { path: at('src/b.ts'), bytes: new Uint8Array([0xff]), expectedVersion: null },
    ],
  })
  expect(filesOf(own)).toMatchObject([
    { kind: 'written', path: 'new.md', before: 'absent', version: sha('new\n') },
    {
      kind: 'written',
      path: 'src/cart.ts',
      before: sha('one\ntwo\n'),
      version: sha('1\n'),
      stamp: await stampOf('src/cart.ts'),
    },
    { kind: 'written', path: 'src/b.ts', before: 'absent', lines: null },
  ])
})

it('tells where a file or a directory went, what a copy made, and what was removed', async () => {
  const own = call()
  const move = async (from: string, to: string) =>
    own.files.move({ path: at(from), target: { path: at(to) }, replace: false })
  await move('src/cart.ts', 'src/basket.ts')
  await move('src', 'lib')
  await own.files.copy({ path: at('lib/basket.ts'), target: { path: at('c.ts') }, replace: false })
  await own.files.remove({ path: at('c.ts'), recursive: false })
  await own.files.remove({ path: at('lib'), recursive: true })
  expect(filesOf(own)).toMatchObject([
    { kind: 'moved', from: 'src/cart.ts', path: 'src/basket.ts', isDirectory: false },
    { kind: 'moved', from: 'src', path: 'lib', isDirectory: true },
    { kind: 'written', path: 'c.ts', before: 'absent', version: null, lines: null },
    { kind: 'removed', path: 'c.ts', isDirectory: false },
    { kind: 'removed', path: 'lib', isDirectory: true },
  ])
})

it('tells nothing of files outside the workspace, whichever way they were reached, nor without one', async () => {
  await mkdir(join(base, 'outside'))
  await writeFile(join(base, 'outside/secret'), 'secret')
  await symlink(join(base, 'outside'), at('door'))
  await symlink(root, join(base, 'outside/back'))
  const own = call({})
  await own.files.read({ path: join(base, 'outside/secret') })
  await own.files.read({ path: at('door/secret') })
  expect(filesOf(own)).toBeUndefined()
  await own.files.read({ path: join(base, 'outside/back/src/cart.ts') })
  expect(filesOf(own)).toMatchObject([{ kind: 'read', path: 'src/cart.ts' }])
  const alone = call({ read: root, write: root }, false)
  await alone.files.read({ path: at('src/cart.ts') })
  expect(filesOf(alone)).toBeUndefined()
})

it('puts a read at when it began and a change at when it was done', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_000 })
  onTestFinished(() => void vi.useRealTimers())
  const took: Record<string, readonly [began: number, ended: number]> = {}
  const own = call(
    undefined,
    true,
    files =>
      Object.fromEntries(
        Object.entries(files).map(([name, operation]) => [
          name,
          async (request: never) => {
            const began = Date.now()
            const answer: unknown = await (operation as (given: never) => Promise<unknown>)(request)
            vi.setSystemTime(Date.now() + 10)
            took[name] = [began, Date.now()]
            return answer
          },
        ]),
      ) as unknown as typeof files,
  )
  const path = at('src/cart.ts')
  const { files } = own
  const last = () => fileTouchesOf(own)?.instances[0]?.files.at(-1)?.atMs
  await files.read({ path })
  expect(last()).toBe(took['read']?.[0])
  for (const [name, request] of [
    ['write', () => files.write({ path, bytes: text('1\n'), mode: 'replace' })],
    ['copy', () => files.copy({ path, target: { path: at('c.ts') }, replace: false })],
    ['move', () => files.move({ path: at('c.ts'), target: { path: at('d.ts') }, replace: false })],
    ['remove', () => files.remove({ path: at('d.ts'), recursive: false })],
  ] as const) {
    await request()
    expect(last(), name).toBe(took[name]?.[1])
  }
})

it('is not whole when there were more changes than it tells, and is for what was only read', () => {
  const touches = createFileTouches({ path: root, roots: [instance(root, 'wsi_1')] })
  const environment = {}
  rememberFileTouches(environment, touches)
  const told = () => {
    const { instances = [], isWhole } = fileTouchesOf(environment) ?? {}
    return [instances[0]?.files.length, isWhole]
  }
  const gone = (name: string) =>
    touches.removed(at(name), by(root), { atMs: 1, isDirectory: false })
  touches.read(at('read'), by(root), { atMs: 1, version: 'v', stamp: null })
  for (let made = 0; made < FILE_TOUCH_LIMIT; made += 1) gone(`f${made}`)
  expect(told()).toEqual([FILE_TOUCH_LIMIT, true])
  gone('one-more')
  expect(told()).toEqual([FILE_TOUCH_LIMIT, false])
})

type Files = EnvironmentFacilities['files']
type Change = 'write' | 'remove' | 'move' | 'copy' | 'commitBatch'
const answering = (operation: Change | 'mkdir', answer: () => unknown) => (files: Files) =>
  ({ ...files, [operation]: async () => answer() }) as Files
const NOT_WHOLE = { instances: [], isWhole: false }
const place = { path: '', replace: false } as const
const changes: Record<Change, (files: ReturnType<typeof call>['files']) => Promise<unknown>> = {
  write: files => files.write({ path: at('a'), bytes: text('a'), mode: 'create' }),
  remove: files => files.remove({ path: at('src/cart.ts'), recursive: false }),
  move: files => files.move({ ...place, path: at('src/cart.ts'), target: { path: at('a') } }),
  copy: files => files.copy({ ...place, path: at('src/cart.ts'), target: { path: at('a') } }),
  commitBatch: files =>
    files.commitBatch({ entries: [{ path: at('a'), bytes: text('a'), expectedVersion: null }] }),
}

describe.each(Object.entries(changes) as [Change, (typeof changes)[Change]][])(
  'a %s',
  (operation, make) => {
    const requestId = 'r'
    const toldOf = async (answer: () => unknown) => {
      const own = call(undefined, true, answering(operation, answer))
      await make(own.files).catch(() => undefined)
      return fileTouchesOf(own)
    }

    it('of which it is not known whether it was made is told as something missing', async () => {
      expect(await toldOf(() => ({ kind: 'unknown', requestId }))).toEqual(NOT_WHOLE)
      const rejected = { kind: 'rejected', requestId, reason: 'effectUnknown' }
      expect(await toldOf(() => rejected)).toEqual(NOT_WHOLE)
      expect(
        await toldOf(() => {
          throw new Error('down')
        }),
      ).toEqual(NOT_WHOLE)
    })

    it('that was refused is not told of', async () => {
      const refused = { kind: 'rejected', requestId, reason: 'conflict' }
      expect(await toldOf(() => refused)).toBeUndefined()
    })

    it('that was made, and nobody says where, is told as something missing', async () => {
      const value = { kind: 'committed', published: [at('a')], version: 'v' }
      expect(await toldOf(() => ({ kind: 'done', requestId, value }))).toEqual(NOT_WHOLE)
    })

    it('that is still under way as the call ends is told as something missing, and then as itself', async () => {
      const held = Promise.withResolvers<void>()
      const own = call(undefined, true, files => {
        const real = files[operation] as (request: never) => Promise<unknown>
        const waiting = async (request: never) => (await held.promise, real(request))
        return { ...files, [operation]: waiting } as unknown as Files
      })
      const making = make(own.files)
      expect(fileTouchesOf(own)).toMatchObject({ isWhole: false })
      held.resolve()
      await making
      expect(fileTouchesOf(own)).toMatchObject({ instances: [{}], isWhole: true })
    })
  },
)

it('tells of a batch that stopped what it published, and as not whole unless it stopped at a conflict', async () => {
  const toldOf = async (reason: string) => {
    const value = { kind: 'unknown', reason, published: [at('a')] }
    const done = { kind: 'done', requestId: 'r', value, verifiedDirectories: [root] }
    const own = call(
      undefined,
      true,
      answering('commitBatch', () => done),
    )
    const entry = { bytes: text('a'), expectedVersion: null }
    const entries = ['a', 'b'].map(name => ({ ...entry, path: at(name) }))
    await own.files.commitBatch({ entries })
    return fileTouchesOf(own)
  }
  const published = [{ files: [{ kind: 'written', path: 'a' }] }]
  expect(await toldOf('conflict')).toMatchObject({ instances: published, isWhole: true })
  for (const reason of ['effectUnknown', 'closed', 'unavailable'])
    expect(await toldOf(reason)).toMatchObject({ instances: published, isWhole: false })
})

it.each([
  ['a batch', 'commitBatch', { kind: 'committed', published: [] as string[] }],
  ['a move', 'move', {}],
] as const)(
  'does not take the one directory it is told of %s for that of each of its files',
  async (_, operation, value) => {
    await mkdir(at('a'))
    await mkdir(at('b'))
    await writeFile(at('a/x'), 'x')
    const paths = [at('a/x'), at('b/y')] as const
    const done = {
      kind: 'done',
      requestId: 'r',
      value: { ...value, published: paths },
      verifiedDirectories: [at('a')],
    }
    const own = call(
      undefined,
      true,
      answering(operation, () => done),
    )
    const entry = { bytes: text('x'), expectedVersion: null }
    if (operation === 'move')
      await own.files.move({ ...place, path: paths[0], target: { path: paths[1] } })
    else await own.files.commitBatch({ entries: paths.map(path => ({ ...entry, path })) })
    const told = fileTouchesOf(own)
    expect(told?.isWhole).toBe(false)
    expect(told?.instances.flatMap(({ files }) => files.map(({ path }) => path))).toEqual(['a/x'])
  },
)

it('takes the one directory it is told of for all its files when they are named in one', async () => {
  await symlink(at('src'), at('way'))
  const done = {
    kind: 'done',
    requestId: 'r',
    value: { kind: 'committed', published: [at('way/x'), at('way/y')] },
    verifiedDirectories: [at('src')],
  }
  const own = call(
    undefined,
    true,
    answering('commitBatch', () => done),
  )
  const entries = done.value.published.map(path => ({
    path,
    bytes: text('x'),
    expectedVersion: null,
  }))
  await own.files.commitBatch({ entries })
  expect(fileTouchesOf(own)).toMatchObject({
    instances: [{ files: [{ path: 'src/x' }, { path: 'src/y' }] }],
    isWhole: true,
  })
})

it('is not whole when a directory comes in from elsewhere, and is when one is made or goes out', async () => {
  const own = call({})
  const out = join(base, 'out')
  await own.files.mkdir({ path: at('made'), parents: false })
  expect(fileTouchesOf(own)).toBeUndefined()
  await own.files.move({ ...place, path: at('src'), target: { path: out } })
  expect(fileTouchesOf(own)).toMatchObject({
    instances: [{ files: [{ kind: 'removed', path: 'src', isDirectory: true }] }],
    isWhole: true,
  })
  await own.files.move({ ...place, path: out, target: { path: at('back') } })
  expect(fileTouchesOf(own)).toMatchObject({
    instances: [{ files: { length: 1 } }],
    isWhole: false,
  })
})

it('is not whole when an instance went with the directory it is in', async () => {
  const own = call({})
  await own.files.remove({ path: base, recursive: true })
  expect(fileTouchesOf(own)).toEqual(NOT_WHOLE)
})

it('tells of each instance by itself, the deepest that holds a file, and of a file that went from one to another', () => {
  const inner = join(root, 'pkg')
  const part = { ...instance(root, 'wsi_1'), path: at('src') }
  const touches = createFileTouches({ path: at('src'), roots: [part, instance(inner, 'wsi_2')] })
  const environment = {}
  rememberFileTouches(environment, touches)
  const made = { atMs: 1, before: 'absent', bytes: null, stamp: null } as const
  touches.written(at('a'), by(root), made)
  touches.written(at('pkg/b'), by(inner), made)
  const found = { atMs: 2, isDirectory: false, stamp: null }
  touches.moved({ from: at('a'), to: at('pkg/a') }, by(root, inner), found)
  touches.moved({ from: at('pkg/b'), to: at('pkg/c') }, by(inner), found)
  const isWhole = () => fileTouchesOf(environment)?.isWhole
  expect(isWhole()).toBe(true)
  const told = fileTouchesOf(environment)
  expect(isToolFileTouches(told)).toBe(true)
  expect(told).toMatchObject({
    instances: [
      {
        instance: 'wsi_1',
        files: [
          { kind: 'written', path: 'a' },
          { kind: 'removed', path: 'a', isDirectory: false },
        ],
      },
      {
        instance: 'wsi_2',
        files: [
          { kind: 'written', path: 'b' },
          { kind: 'written', path: 'a' },
          { kind: 'moved', from: 'b', path: 'c' },
        ],
      },
    ],
    isWhole: true,
  })
  touches.moved({ from: at('d'), to: at('pkg/d') }, by(root, inner), {
    ...found,
    isDirectory: true,
  })
  expect(isWhole()).toBe(false)
})

it('finds the lines of each file of one call as if it were the only one, and past so much of it all does not say', async () => {
  const own = call()
  const lines = (line: (index: number) => string) =>
    Array.from({ length: 1_500 }, (_, index) => `${line(index)}\n`).join('')
  const before = lines(index => `${index}`)
  const after = lines(index => (index % 3 === 0 && index < 480 ? 'x' : `${index}`))
  const paths = ['a', 'b', 'c', 'd']
  for (const path of paths) {
    await writeFile(at(path), before)
    await own.files.read({ path: at(path) })
  }
  await own.files.commitBatch({
    entries: paths.map(path => ({
      path: at(path),
      bytes: text(after),
      expected: { digest: sha(before) as `sha256:${string}` },
    })),
  })
  const places = () =>
    filesOf(own)?.flatMap(file => (file.kind === 'written' ? [file.lines?.places.length] : []))
  expect(places()).toEqual([160, 160, 160, 160])

  const bytes = text('0123456789abcde\n'.repeat((COMPARED_BYTES * 3) / 4 / 16))
  for (const path of ['e', 'f', 'g'])
    await own.files.write({ path: at(path), bytes, mode: 'create' })
  expect(places()?.slice(-3)).toEqual([1, 1, undefined])
})

it('does not say which lines changed once finding them took one call too long', async () => {
  const own = call()
  const lines = (word: string) =>
    Array.from({ length: 1_100 }, (_, index) => `${word}${index}\n`).join('')
  const paths = Array.from({ length: 18 }, (_, index) => `f${index}`)
  for (const path of paths) {
    await writeFile(at(path), lines('a'))
    await own.files.read({ path: at(path) })
  }
  await own.files.commitBatch({
    entries: paths.map(path => ({
      path: at(path),
      bytes: text(lines('b')),
      expected: { digest: sha(lines('a')) as `sha256:${string}` },
    })),
  })
  const told = filesOf(own)?.flatMap(file =>
    file.kind === 'written' ? [file.lines?.places.length] : [],
  )
  expect(told).toEqual([...Array.from({ length: 16 }, () => 1), undefined, undefined])
})
