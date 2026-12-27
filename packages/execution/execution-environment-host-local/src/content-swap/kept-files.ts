import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type {
  FileDigest,
  FileKeptRef,
  FileSetAsideRoom,
  KeptFile,
} from '@omne-harness/execution-environment-contract'
import { errorCode } from '../host-paths.ts'
import { contentOf } from './file-content.ts'
import { opened, stepped } from './turn-work.ts'

export type KeptLimits = Readonly<{ overwrittenRetainedBytes: number; overwrittenKeepMs: number }>

export type KeptFiles = Readonly<{
  /** What stands in the way of setting such a file aside, after what is past its time has been cleared. */
  refusalFor(bytes: bigint): Promise<FileSetAsideRoom | undefined>
  /** Over again until a last look finds nothing in the file but what is set aside, or the `known`. */
  keepAll(file: FileHandle, at: KeepAt): Promise<Accounted>
  discard(kept: FileKeptRef): Promise<void>
  since(ms: number): Promise<readonly (FileKeptRef & KeptFile)[]>
  open(kept: FileKeptRef): Promise<Readonly<{ facts: KeptFile; content: FileHandle }> | undefined>
}>

export type KeepAt = Readonly<{
  path: string
  known?: FileDigest
  onStep?: ((step: 'found' | 'kept') => Promise<void>) | undefined
}>

/** `isAll` is false when the file was still being written to after so many copies: the last of them is kept. */
export type Accounted = Readonly<{ kept: FileKeptRef | undefined; isAll: boolean }>

const COPIES = 5
const CONTENT = 'content'
const FACTS = 'facts.json'
const PARTIAL = '.part-'
const NAMED = /^(?:\.part-)?(\d+)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u
const REST_MS = 20
const REST_CHECKS = 25

/** Another program may still be in the middle of what it writes, so it is copied once it has been still for a moment. */
async function atRest(file: FileHandle): Promise<void> {
  let before = await file.stat({ bigint: true })
  for (let check = 0; check < REST_CHECKS; check++) {
    await delay(REST_MS)
    const after = await file.stat({ bigint: true })
    if (after.size === before.size && after.mtimeNs === before.mtimeNs) return
    before = after
  }
}

async function syncDirectory(path: string): Promise<void> {
  const directory = opened(await open(path, constants.O_RDONLY | constants.O_DIRECTORY))
  try {
    await directory.sync()
    stepped()
  } finally {
    await directory.close()
  }
}

async function madeDirectory(path: string): Promise<void> {
  const first = await mkdir(path, { recursive: true, mode: 0o700 })
  if (first === undefined) return
  for (let made = path; made !== dirname(first); made = dirname(made)) await syncDirectory(made)
  await syncDirectory(dirname(first))
}

async function writeFacts(path: string, facts: KeptFile): Promise<void> {
  const file = opened(await open(path, 'wx', 0o600))
  try {
    await file.writeFile(JSON.stringify(facts))
    await file.sync()
  } finally {
    await file.close()
  }
}

/** One directory each, put there whole by a rename: what bears a name without `.part-` is complete. */
export function createKeptFiles(
  directory: string,
  limits: KeptLimits,
  now: () => number = () =>
    /* wall-clock: clock-source -- The days a file set aside is kept count across restarts. */ Date.now(),
): KeptFiles {
  const expired = (keptAtMs: number) => now() - keptAtMs >= limits.overwrittenKeepMs

  function keptAtOf(id: string): number | undefined {
    const [, keptAtMs] = NAMED.exec(id) ?? []
    return keptAtMs === undefined || id.startsWith(PARTIAL) || expired(Number(keptAtMs))
      ? undefined
      : Number(keptAtMs)
  }

  /** Two of the largest fit, so one file alone never stops the changes of the others. */
  const mostBytes = Math.max(1, Math.floor(limits.overwrittenRetainedBytes / 2))

  async function refusalFor(size: bigint): Promise<FileSetAsideRoom | undefined> {
    if (size > BigInt(mostBytes)) return { full: 'tooLargeToSetAside', mostBytes }
    const left: (readonly [keptAtMs: number, bytes: number])[] = []
    for (const name of await namesHere()) {
      const [, keptAtMs] = NAMED.exec(name) ?? []
      if (keptAtMs === undefined) continue
      if (expired(Number(keptAtMs)))
        await rm(join(directory, name), { recursive: true, force: true })
      else {
        const { size } = await stat(join(directory, name, CONTENT)).catch(() => ({ size: 0 }))
        left.push([Number(keptAtMs), size])
      }
      stepped()
    }
    let bytes = left.reduce((sum, [, size]) => sum + size, 0)
    let freesAtMs: number | undefined
    for (const [keptAtMs, size] of left.toSorted(([one], [other]) => one - other)) {
      if (bytes < limits.overwrittenRetainedBytes) break
      bytes -= size
      freesAtMs = keptAtMs + limits.overwrittenKeepMs
    }
    return freesAtMs === undefined ? undefined : { full: 'setAside', freesAtMs }
  }

  const namesHere = () =>
    readdir(directory).catch(error => {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    })

  const factsOf = async (id: string) =>
    JSON.parse(await readFile(join(directory, id, FACTS), 'utf8')) as KeptFile

  async function copyOf(file: FileHandle, path: string) {
    await atRest(file)
    const keptAtMs = now()
    const id = `${keptAtMs}-${randomUUID()}`
    const partial = join(directory, `${PARTIAL}${id}`)
    await madeDirectory(directory)
    await mkdir(partial, { mode: 0o700 })
    try {
      const copy = opened(await open(join(partial, CONTENT), 'wx', 0o600))
      let content: Awaited<ReturnType<typeof contentOf>>
      try {
        content = await contentOf(file, copy)
        await copy.sync()
        stepped()
      } finally {
        await copy.close()
      }
      const { digest, stat: at } = content
      await writeFacts(join(partial, FACTS), { path, keptAtMs, digest, sizeBytes: Number(at.size) })
      await syncDirectory(partial)
      await rename(partial, join(directory, id))
      await syncDirectory(directory)
      return { id, digest }
    } catch (error) {
      await rm(partial, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  async function keepAll(file: FileHandle, { path, known, onStep }: KeepAt): Promise<Accounted> {
    let last: Awaited<ReturnType<typeof copyOf>> | undefined
    for (let copies = 0; ; copies++) {
      const { digest } = await contentOf(file)
      const isAll = digest === (last?.digest ?? known)
      if (isAll || copies === COPIES) return { kept: last && { id: last.id }, isAll }
      await onStep?.('found')
      const copy = await copyOf(file, path)
      if (last !== undefined) await rm(join(directory, last.id), { recursive: true, force: true })
      last = copy
      await onStep?.('kept')
    }
  }

  return {
    refusalFor,
    keepAll,
    discard: ({ id }) => rm(join(directory, id), { recursive: true, force: true }),
    async since(ms) {
      const found: (FileKeptRef & KeptFile)[] = []
      for (const id of await namesHere()) {
        const keptAtMs = keptAtOf(id)
        if (keptAtMs === undefined || keptAtMs < ms) continue
        const facts = await factsOf(id).catch(error => {
          if (errorCode(error) !== 'ENOENT') throw error
        })
        if (facts !== undefined) found.push({ id, ...facts })
      }
      return found.toSorted((one, other) => one.keptAtMs - other.keptAtMs)
    },
    async open({ id }) {
      if (keptAtOf(id) === undefined) return undefined
      try {
        const facts = await factsOf(id)
        return { facts, content: await open(join(directory, id, CONTENT), 'r') }
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return undefined
        throw error
      }
    },
  }
}
