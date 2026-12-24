import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { FileKeptRef, KeptFile } from '@omne-harness/execution-environment-contract'
import { errorCode } from '../host-paths.ts'
import { contentOf } from './file-content.ts'

export type KeptLimits = Readonly<{ overwrittenRetainedBytes: number; overwrittenKeepMs: number }>

export type KeptFiles = Readonly<{
  /** False at the bound, after what is past its time has been cleared. */
  hasRoom(): Promise<boolean>
  /** Durable when it returns. It takes no notice of the bound: what is in hand here has no other place. */
  keep(file: FileHandle, path: string): Promise<FileKeptRef>
  open(kept: FileKeptRef): Promise<Readonly<{ facts: KeptFile; content: FileHandle }> | undefined>
}>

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
  const directory = await open(path, constants.O_RDONLY | constants.O_DIRECTORY)
  try {
    await directory.sync()
  } finally {
    await directory.close()
  }
}

async function writeFacts(path: string, facts: KeptFile): Promise<void> {
  const file = await open(path, 'wx', 0o600)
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

  async function hasRoom() {
    let names: string[]
    try {
      names = await readdir(directory)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return true
      throw error
    }
    let bytes = 0
    for (const name of names) {
      const [, keptAtMs] = NAMED.exec(name) ?? []
      if (keptAtMs === undefined) continue
      if (expired(Number(keptAtMs)))
        await rm(join(directory, name), { recursive: true, force: true })
      else
        bytes += await stat(join(directory, name, CONTENT)).then(
          found => found.size,
          () => 0,
        )
    }
    return bytes < limits.overwrittenRetainedBytes
  }

  async function keep(file: FileHandle, path: string) {
    await atRest(file)
    const keptAtMs = now()
    const id = `${keptAtMs}-${randomUUID()}`
    const partial = join(directory, `${PARTIAL}${id}`)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    await mkdir(partial, { mode: 0o700 })
    try {
      const copy = await open(join(partial, CONTENT), 'wx', 0o600)
      let content: Awaited<ReturnType<typeof contentOf>>
      try {
        content = await contentOf(file, copy)
        await copy.sync()
      } finally {
        await copy.close()
      }
      const { digest, stat: at } = content
      await writeFacts(join(partial, FACTS), { path, keptAtMs, digest, sizeBytes: Number(at.size) })
      await syncDirectory(partial)
      await rename(partial, join(directory, id))
      await syncDirectory(directory)
      return { id }
    } catch (error) {
      await rm(partial, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  return {
    hasRoom,
    keep,
    async open({ id }) {
      const [, keptAtMs] = NAMED.exec(id) ?? []
      if (keptAtMs === undefined || id.startsWith(PARTIAL) || expired(Number(keptAtMs)))
        return undefined
      try {
        const facts = JSON.parse(await readFile(join(directory, id, FACTS), 'utf8')) as KeptFile
        return { facts, content: await open(join(directory, id, CONTENT), 'r') }
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return undefined
        throw error
      }
    },
  }
}
