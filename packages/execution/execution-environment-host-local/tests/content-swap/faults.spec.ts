import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  at,
  bench,
  clear,
  common,
  digestOf,
  filesOf,
  holdsDirectories,
  removeOn,
  replaceOn,
  sideNamesIn,
  text,
  type Bench,
  type Files,
} from './changing.ts'
import { failWith } from './held-faults.ts'

const faults = vi.hoisted(() => ({
  before: undefined as
    | ((operation: string, names: readonly string[]) => Promise<unknown>)
    | undefined,
  after: undefined as
    | ((operation: string, names: readonly string[]) => Promise<unknown>)
    | undefined,
}))

vi.mock('../../src/linux-files/held-directory.ts', async original => {
  const { withFaults } = await import('./held-faults.ts')
  return withFaults(
    await original<typeof import('../../src/linux-files/held-directory.ts')>(),
    faults,
  )
})

vi.mock('../../src/macos-files/held-directory.ts', async original => {
  const { withFaults } = await import('./held-faults.ts')
  return withFaults(
    await original<typeof import('../../src/macos-files/held-directory.ts')>(),
    faults,
  )
})

let b: Bench
let path: string

beforeEach(async ({ skip }) => {
  skip(!holdsDirectories)
  b = await bench()
  path = join(b.dir, 'note.md')
  await writeFile(path, 'before')
})
afterEach(() => {
  faults.before = faults.after = undefined
  return clear(b)
})

const unknown = { kind: 'unknown', requestId: 'r' }
const other = () => join(b.dir, 'other')
const fresh = async () => ({ ...(await at(other(), b.dir)), bytes: text('after') })
const toOther = async () => ({ path: other(), named: (await at(b.dir)).named })

type Change = (files: Files) => Promise<unknown>
const changes: Readonly<Record<string, Change>> = {
  'a write on the content': files => replaceOn(files, path, 'before', 'after'),
  'a plain write': async files =>
    files.write({ ...(await at(path)), mode: 'replace', bytes: text('after') }),
  'a new file': async files => files.write({ ...(await fresh()), mode: 'create' }),
  'a removal on the content': files => removeOn(files, path, 'before'),
  'a removal': async files => files.remove({ ...(await at(path)), recursive: false }),
  'a move': async files =>
    files.move({ ...(await at(path)), target: await toOther(), replace: false }),
  'a copy': async files =>
    files.copy({ ...(await at(path)), target: await toOther(), replace: false }),
}

it.each(Object.entries(changes))(
  'does not say of %s that it is done when it may not last',
  async (_, change) => {
    faults.before = async operation => {
      if (operation === 'sync') throw failWith('EIO')
    }
    expect(await change(filesOf(b))).toEqual(unknown)
  },
)

it('does not count an entry of a batch whose name may not last as put in place', async () => {
  faults.before = async operation => {
    if (operation === 'sync') throw failWith('EIO')
  }
  const { named } = await at(path)
  const entries = [{ path, named, bytes: text('after'), expected: { digest: digestOf('before') } }]
  expect(await filesOf(b).commitBatch({ ...common, entries })).toMatchObject({
    value: { kind: 'unknown', reason: 'effectUnknown', published: [] },
  })
})

it.each(['a write on the content', 'a plain write'])(
  'answers unknown to %s that was done and not told, and does not do it again',
  async name => {
    let done = 0
    faults.after = async operation => {
      if (operation !== 'moveOver' && operation !== 'exchange') return
      done++
      throw failWith('EIO')
    }
    expect(await changes[name]?.(filesOf(b))).toEqual(unknown)
    expect(done).toBe(1)
    expect(await readFile(path, 'utf8')).toBe('after')
    faults.after = undefined
    await filesOf(b).list(await at(b.dir))
    expect(await sideNamesIn(b.dir)).toEqual([])
  },
)

it('answers unknown, not unavailable, once part of a directory has been removed', async () => {
  const inner = join(b.dir, 'inner')
  await mkdir(join(inner, 'deep'), { recursive: true })
  await writeFile(join(inner, 'deep', 'one'), '1')
  await writeFile(join(inner, 'two'), '2')
  faults.before = async (operation, [name]) => {
    if (operation === 'remove' && name === 'two') throw failWith('ECANCELED')
  }
  const removal = { ...(await at(inner)), recursive: true }
  expect(await filesOf(b).remove(removal)).toEqual(unknown)
  expect(await readdir(inner)).toEqual(['two'])
})
