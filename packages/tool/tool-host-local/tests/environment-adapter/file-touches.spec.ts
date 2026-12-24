import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { workspaceCodec } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import {
  originRef,
  type EnvironmentFacilities,
  type EnvironmentLease,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import { createHostFiles, hostObjectToken } from '@omne-harness/execution-environment-host-local'
import { isToolFileTouches } from '@omne-harness/tool-contract/provider'
import { createAuthorEnvironment } from '../../src/author-environment.ts'
import { fileTouchesOf, joinedTouches, withoutLines } from '../../src/file-touches.ts'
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

function call(scope: FilesScope = { read: root, write: root }, isAttached = true) {
  const setAside = { stateDirectory: base, retainedBytes: 1_000_000, keepMs: 1_000_000 }
  const files = createHostFiles(scope, undefined, setAside)
  const facilities: Partial<EnvironmentFacilities> = { files }
  const lease = {
    placement: { binding: { kind: 'host_machine' } },
    facility: key => facilities[key],
  } as EnvironmentLease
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
      workspace: isAttached ? { id: workspace, instance: 'wsi_1' } : null,
      files: scope,
    },
  })
}

const text = (value: string) => new TextEncoder().encode(value)
const sha = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const at = (path: string) => join(root, path)
const stampOf = async (path: string) => {
  const { size, mtimeMs } = await stat(at(path), { bigint: true })
  return { sizeBytes: Number(size), modifiedMs: Number(mtimeMs) }
}
const span = (start: number, count: number) => ({ start, count })

function filesOf(environment: unknown) {
  const told = fileTouchesOf(environment)
  if (told !== undefined) expect(isToolFileTouches(told)).toBe(true)
  return told?.files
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
  expect(fileTouchesOf(own)).toMatchObject({ instance: 'wsi_1' })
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

it('puts the files of a call and of those its program made together, of one instance', () => {
  const read = (path: string) => ({ kind: 'read', path, version: null, stamp: null }) as const
  const of = (instance: string, ...paths: string[]) => ({
    workspace: 'wsp_1',
    instance,
    files: paths.map(read),
  })
  expect(joinedTouches([undefined, of('a', 'x', 'y'), of('b', 'z'), of('a', 'x')])).toEqual(
    of('a', 'y', 'x'),
  )
  expect(joinedTouches([undefined])).toBeUndefined()
  const written = {
    kind: 'written',
    path: 'x',
    before: null,
    version: null,
    stamp: null,
    lines: { places: [], more: 1 },
  } as const
  expect(withoutLines({ ...of('a'), files: [written] }).files).toEqual([
    { ...written, lines: null },
  ])
})
