import { existsSync } from 'node:fs'
import { open, readFile, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HostFileDiagnostic } from '../../src/host-files.ts'
import {
  at,
  bench,
  clear,
  digestOf,
  filesOf,
  replaceOn,
  text,
  type Bench,
} from '../content-swap/changing.ts'

const helper = vi.hoisted(() => ({ isMissing: false }))
vi.mock('../../src/macos-files/helper-program.ts', async original => {
  const actual = await original<typeof import('../../src/macos-files/helper-program.ts')>()
  return {
    filesHelper: async () =>
      helper.isMissing ? { kind: 'missing', missing: 'commandLineTools' } : actual.filesHelper(),
  }
})

let b: Bench
let path: string
let told: HostFileDiagnostic[]

beforeEach(async ({ skip }) => {
  skip(process.platform !== 'darwin')
  b = await bench()
  path = join(b.dir, 'note.md')
  await writeFile(path, 'before')
  told = []
})
afterEach(async () => {
  helper.isMissing = false
  if (b !== undefined) await clear(b)
})

const diagnose = (each: HostFileDiagnostic) => void told.push(each)
const unavailable = { kind: 'rejected', requestId: 'r', reason: 'unavailable' }
const unknown = { kind: 'unknown', requestId: 'r' }
const lacks = (source: string, operation: string) => [
  { kind: 'filesUnavailable', source, operation, requestId: 'r' },
]

it('writes a file where no helper can be had, when nothing is asked of what is there', async () => {
  helper.isMissing = true
  const files = filesOf(b, { diagnose })
  const other = join(b.dir, 'other')
  expect(
    await files.write({ ...(await at(path)), mode: 'replace', bytes: text('after') }),
  ).toMatchObject({ kind: 'done' })
  expect(
    await files.write({ ...(await at(other, b.dir)), mode: 'create', bytes: text('new') }),
  ).toMatchObject({ kind: 'done' })
  expect(await files.read(await at(path))).toMatchObject({ kind: 'done' })
  expect([await readFile(path, 'utf8'), await readFile(other, 'utf8')]).toEqual(['after', 'new'])
  expect(told).toEqual([])
})

it.each(['a file', 'the directory of a new file'])(
  'does not say that it wrote where no helper can be had when %s may not last',
  async what => {
    helper.isMissing = true
    const files = filesOf(b)
    const some = await open(path, 'r')
    const handle = Object.getPrototypeOf(some) as FileHandle
    await some.close()
    const sync = vi.spyOn(handle, 'sync').mockImplementation(async function (this: FileHandle) {
      if ((await this.stat()).isDirectory() === (what !== 'a file'))
        throw Object.assign(new Error('EIO'), { code: 'EIO' })
    })
    try {
      const create = { ...(await at(join(b.dir, 'other'), b.dir)), mode: 'create' as const }
      expect(await files.write({ ...create, bytes: text('new') })).toEqual(unknown)
      const replaced = files.write({ ...(await at(path)), mode: 'replace', bytes: text('after') })
      expect(await replaced).toMatchObject({ kind: what === 'a file' ? 'unknown' : 'done' })
    } finally {
      sync.mockRestore()
    }
  },
)

it('refuses as unavailable, and not as a thing the system cannot do, what needs the helper', async () => {
  helper.isMissing = true
  const files = filesOf(b, { diagnose })
  expect(await replaceOn(files, path, 'before', 'after')).toEqual(unavailable)
  expect(told.splice(0)).toEqual(lacks('helper', 'write'))
  const create = { ...(await at(join(b.dir, 'new'), b.dir)), mode: 'create' as const }
  expect(await files.write({ ...create, bytes: text('new'), expected: 'absent' })).toEqual(
    unavailable,
  )
  expect(await files.stat({ ...(await at(path)), contentChecked: true })).toEqual(unavailable)
  const entries = [
    { ...(await at(path)), bytes: text('x'), expected: { digest: digestOf('before') } },
  ]
  expect(await files.commitBatch({ ...(await at(path)), entries })).toEqual(unavailable)
  const rooted = filesOf(b, { rooted: true, diagnose })
  expect(
    await rooted.write({ ...(await at(path)), mode: 'replace', bytes: text('after') }),
  ).toEqual(unavailable)
  expect(await readFile(path, 'utf8')).toBe('before')
  expect(existsSync(join(b.dir, 'new'))).toBe(false)
  told.length = 0
  helper.isMissing = false
  expect(await replaceOn(files, path, 'before', 'after')).toMatchObject({ kind: 'done' })
  expect(await rooted.read(await at(path))).toMatchObject({ kind: 'done' })
  expect(told).toEqual([])
})

it('tells which it lacks of a root that is not there and of a directory it cannot probe in', async () => {
  const request = await at(path)
  await rm(b.state, { recursive: true })
  expect(await filesOf(b, { rooted: true, diagnose }).read(request)).toEqual(unavailable)
  expect(told.splice(0)).toEqual(lacks('prerequisite', 'read'))
  const files = filesOf(b, { rooted: true, diagnose })
  await rm(b.dir, { recursive: true })
  expect(await files.read(request)).toEqual(unavailable)
  expect(told).toEqual(lacks('root', 'read'))
})

it('asks once what the system can do, for every engine made over the same state directory', async () => {
  const read = async () => filesOf(b, { rooted: true }).read(await at(path))
  helper.isMissing = true
  expect(await read()).toMatchObject(unavailable)
  helper.isMissing = false
  expect(await read()).toMatchObject({ kind: 'done' })
  helper.isMissing = true
  expect(await read()).toMatchObject({ kind: 'done' })
})
