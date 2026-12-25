import {
  appendFile,
  link,
  mkdir,
  open,
  readdir,
  readFile,
  truncate,
  writeFile,
  type FileHandle,
} from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sideNames } from '../../src/content-swap/side-names.ts'
import { createHostFilesEngine, type HostFileDiagnostic } from '../../src/host-files.ts'
import {
  asideIn,
  at,
  bench,
  clear,
  common,
  digestOf,
  filesOf,
  removeOn,
  replaceOn,
  text,
  type Bench,
} from '../content-swap/changing.ts'

const faults = vi.hoisted(() => ({
  before: undefined as
    | ((operation: string, names: readonly string[]) => Promise<unknown>)
    | undefined,
  after: undefined as
    | ((operation: string, names: readonly string[]) => Promise<unknown>)
    | undefined,
}))

vi.mock('../../src/macos-files/held-directory.ts', async original => {
  const { withFaults } = await import('../content-swap/held-faults.ts')
  return withFaults(
    await original<typeof import('../../src/macos-files/held-directory.ts')>(),
    faults,
  )
})

/** Nothing here waits for the clock: the time a turn may stand still passes when a case says so. */
const STALL_MS = 60_000
const pass = (ms: number) => void vi.advanceTimersByTime(ms)

let b: Bench
let path: string
let told: HostFileDiagnostic[]
let handles: FileHandle
let letGo: (() => void)[]

beforeEach(async ({ skip }) => {
  skip(process.platform !== 'darwin')
  b = await bench()
  path = join(b.dir, 'note.md')
  await writeFile(path, 'before')
  told = []
  letGo = []
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const some = await open(path, 'r')
  handles = Object.getPrototypeOf(some) as FileHandle
  await some.close()
})
afterEach(async () => {
  faults.before = faults.after = undefined
  for (const go of letGo) go()
  vi.restoreAllMocks()
  vi.useRealTimers()
  if (b !== undefined) await clear(b)
})

const files = (options: Parameters<typeof filesOf>[1] = {}) =>
  filesOf(b, { diagnose: each => void told.push(each), ...options })
const theirs = (into = path) => ({
  onStep: async (step: string) => {
    if (step === 'checked') await writeFile(into, 'theirs')
  },
})
/** The disk gives no answer until the end of the case, and the time a turn may stand still goes by. */
const stuck = () =>
  new Promise<void>(resolve => {
    letGo.push(resolve)
    setImmediate(() => pass(STALL_MS + 1_000))
  })
/** The disk answers again, and what waited for it comes to its end. */
async function goOn(isOver: () => boolean): Promise<void> {
  for (const go of letGo.splice(0)) go()
  while (!isOver()) await new Promise(resolve => setImmediate(resolve))
}
const setAsideAt = (kept: string | undefined) => [{ kind: 'leftoverSetAside', path, kept }]
const read = async (id: string | undefined) => {
  const found = await filesOf(b).readKept({ ...common, kept: { id: id ?? '' } })
  return found.kind === 'done' ? new TextDecoder().decode(found.value.bytes) : found.kind
}

it('goes on for as long as something is done, however long it takes in all', async () => {
  let passed = 0
  faults.before = async (_, names) => {
    // Whether a helper works at all is tried in a directory of its own, in a few steps.
    if (names.includes('made')) return
    pass(0.9 * STALL_MS)
    passed += 0.9 * STALL_MS
  }
  expect(await replaceOn(files(), path, 'before', 'after')).toMatchObject({ kind: 'done' })
  const tree = join(b.dir, 'tree')
  await mkdir(tree)
  for (let index = 0; index < 8; index++) await writeFile(join(tree, `f${index}`), '')
  const removal = { ...(await at(tree)), recursive: true }
  expect(await files().remove(removal)).toMatchObject({ kind: 'done' })
  expect(passed).toBeGreaterThan(20 * STALL_MS)
})

it('copies a file that takes many times as long as one step may', async () => {
  await writeFile(path, Buffer.alloc(16 * 64 * 1024, 'x'))
  const slowly = handles.read
  vi.spyOn(handles, 'read').mockImplementation(async function (this: FileHandle, ...given) {
    pass(0.9 * STALL_MS)
    return Reflect.apply(slowly, this, given) as never
  })
  const target = { path: join(b.dir, 'copy'), named: (await at(b.dir)).named }
  const copied = await files().copy({ ...(await at(path)), target, replace: false })
  expect(copied).toMatchObject({ kind: 'done' })
  expect((await readFile(target.path)).length).toBe(16 * 64 * 1024)
})

it.each([
  ['a write', replaceOn],
  ['a removal', removeOn],
] as const)(
  'says where that is which another wrote when the disk stops answering before %s has ended',
  async (_, change) => {
    let isSwapped = false
    let ends = 0
    faults.after = async does => {
      isSwapped ||= ['exchange', 'moveToFree'].includes(does)
    }
    faults.before = async does => {
      if (!isSwapped || does !== 'sync') return
      await stuck()
      ends++
    }
    const answer = await change(files(theirs()), path, 'before', 'after')
    const [id] = await readdir(asideIn(b))
    expect(answer).toEqual({ kind: 'unknown', requestId: 'r', kept: { id } })
    expect(told).toEqual(setAsideAt(id))
    expect(await read(id)).toBe('theirs')
    await goOn(() => ends > 0)
    expect(told).toEqual(setAsideAt(id))
  },
)

it('says of a batch what was put in place, and where that is which another wrote, once the disk stops answering', async () => {
  const second = join(b.dir, 'second.md')
  await writeFile(second, 'before')
  let swaps = 0
  faults.before = async does => {
    if (does === 'exchange' && ++swaps === 2) await stuck()
  }
  const entries = await Promise.all(
    [path, second].map(async each => ({
      ...(await at(each)),
      bytes: text('after'),
      expected: { digest: digestOf('before') },
    })),
  )
  let isMet = false
  const onStep = async (step: string) => {
    if (step !== 'checked' || isMet) return
    isMet = true
    await writeFile(path, 'theirs')
  }
  const answer = await files({ onStep }).commitBatch({ ...common, entries })
  const [id] = await readdir(asideIn(b))
  expect(answer).toMatchObject({
    kind: 'done',
    value: {
      kind: 'unknown',
      reason: 'effectUnknown',
      batch: { id: expect.any(String) as string },
      published: [path],
      kept: [{ path, kept: { id } }],
    },
  })
  expect(told).toEqual(setAsideAt(id))
})

it('answers though the directory cannot be closed, and closes it once it can', async () => {
  let closes = 0
  faults.before = async does => {
    if (does === 'sync') await stuck()
    if (does === 'close') {
      await stuck()
      closes++
    }
  }
  const engine = createHostFilesEngine({ stateDirectory: b.state })
  const answer = await replaceOn(
    engine.facilityFor('a', common.access.tenant),
    path,
    'before',
    'after',
  )
  expect(answer).toMatchObject({ kind: 'unknown' })
  expect([closes, engine.openCount('a')]).toEqual([0, 2])
  await goOn(() => engine.openCount('a') === 0)
  expect([closes, engine.openCount('a')]).toEqual([1, 0])
})

it('leaves nothing of a copy that was stopped, and takes it for the work of nobody', async () => {
  await writeFile(path, Buffer.alloc(4 * 64 * 1024, 'x'))
  const quickly = handles.read
  let reads = 0
  vi.spyOn(handles, 'read').mockImplementation(async function (this: FileHandle, ...given) {
    if (++reads === 3) await stuck()
    return Reflect.apply(quickly, this, given) as never
  })
  const target = { path: join(b.dir, 'copy'), named: (await at(b.dir)).named }
  const engine = createHostFilesEngine({
    stateDirectory: b.state,
    diagnose: each => void told.push(each),
  })
  const own = engine.facilityFor('a', common.access.tenant)
  const copied = await own.copy({ ...(await at(path)), target, replace: false })
  expect(copied).toMatchObject({ kind: 'unknown' })
  expect(await readdir(b.dir)).toHaveLength(2)
  // What the copy reads from and writes to is still open, and the scope is not settled before both are closed.
  expect([engine.openCount('a'), await engine.closeOwned('a')]).toEqual([2, 2])
  await own.list(await at(b.dir))
  expect(await readdir(b.dir)).toEqual(['note.md'])
  expect(told).toEqual([])
  await goOn(() => engine.openCount('a') === 0)
  expect([engine.openCount('a'), await engine.closeOwned('a')]).toEqual([0, 0])
})

it('copies no more than there was when it began of a file that grows as fast as it is read', async () => {
  const block = Buffer.alloc(64 * 1024, 'x')
  await writeFile(path, Buffer.concat([block, block]))
  const quickly = handles.read
  let reads = 0
  vi.spyOn(handles, 'read').mockImplementation(async function (this: FileHandle, ...given) {
    if (++reads < 40) await appendFile(path, block)
    return Reflect.apply(quickly, this, given) as never
  })
  const target = { path: join(b.dir, 'copy'), named: (await at(b.dir)).named }
  const copied = await files().copy({ ...(await at(path)), target, replace: false })
  expect(copied).toMatchObject({ kind: 'done' })
  expect((await readFile(target.path)).length).toBe(2 * block.length)
})

it('puts a large copy on the disk part by part, so that no part of it takes too long', async () => {
  const bytes = 40 * 1024 * 1024
  await truncate(path, bytes)
  const synced: number[] = []
  const sync = handles.datasync
  vi.spyOn(handles, 'datasync').mockImplementation(async function (this: FileHandle) {
    synced.push((await this.stat()).size)
    return Reflect.apply(sync, this, [])
  })
  const target = { path: join(b.dir, 'copy'), named: (await at(b.dir)).named }
  const copied = await files().copy({ ...(await at(path)), target, replace: false })
  expect(copied).toMatchObject({ kind: 'done' })
  expect(synced).toEqual([16, 32].map(megabytes => megabytes * 1024 * 1024))
})

it('takes a copy with a second name for the work of another, and keeps what is in it', async () => {
  const [copied, second] = [join(b.dir, sideNames('note.md').copied), join(b.dir, 'second')]
  await writeFile(copied, 'half')
  await link(copied, second)
  await files().list(await at(b.dir))
  expect((await readdir(b.dir)).sort()).toEqual(['note.md', 'second'])
  const [id] = await readdir(asideIn(b))
  expect(told).toEqual(setAsideAt(id))
  expect(await read(id)).toBe('half')
})

it('does not take for its own what is no copy under the name of one', async () => {
  const { copied } = sideNames('note.md')
  await mkdir(join(b.dir, copied))
  await files().list(await at(b.dir))
  const [, found = ''] = (await readdir(b.dir)).sort()
  expect(found).toMatch(/^note\.md\.omne-found-/u)
  expect(told).toEqual([{ kind: 'leftoverFound', path, found: join(b.dir, found) }])
})
