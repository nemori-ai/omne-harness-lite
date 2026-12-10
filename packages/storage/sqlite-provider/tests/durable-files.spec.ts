import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { localDurableFiles, medianSyncMs, probeDurableFiles } from '../src/durable-files.ts'

const homes: string[] = []

const home = (): string => {
  const made = realpathSync(mkdtempSync(join(tmpdir(), 'omne-durable-')))
  homes.push(made)
  return made
}

afterEach(() => {
  for (const made of homes.splice(0)) rmSync(made, { recursive: true, force: true })
})

const fixture = fileURLToPath(new URL('./fixtures/durable-crash.ts', import.meta.url))

describe('localDurableFiles.write', () => {
  it('publishes whole content and leaves no draft behind', async () => {
    const at = home()
    const path = join(at, 'file')
    await localDurableFiles.write(path, draft => draft.writeFile('first'))
    await localDurableFiles.write(path, draft => draft.writeFile('second'))
    expect(await readFile(path, 'utf8')).toBe('second')
    expect(readdirSync(at).filter(name => name.endsWith('.draft'))).toEqual([])
  })

  it('shows the old content while the new one is still being written', async () => {
    const at = home()
    const path = join(at, 'file')
    await writeFile(path, 'old')
    let release = (): void => undefined
    const held = new Promise<void>(resolve => (release = resolve))
    let reached = (): void => undefined
    const inside = new Promise<void>(resolve => (reached = resolve))
    const writing = localDurableFiles.write(path, async draft => {
      await draft.writeFile('new')
      reached()
      await held
    })
    await inside
    expect(await readFile(path, 'utf8')).toBe('old')
    release()
    await writing
    expect(await readFile(path, 'utf8')).toBe('new')
  })

  it('keeps the old content when the writer is killed between draft and rename', async () => {
    const at = home()
    const path = join(at, 'file')
    await writeFile(path, 'old')
    const child = spawn(process.execPath, [fixture, path, 'new'], { stdio: 'ignore' })
    const [code, signal] = await new Promise<readonly [number | null, string | null]>(resolve =>
      child.once('exit', (code, signal) => resolve([code, signal])),
    )
    expect(code).toBeNull()
    expect(signal).toBe('SIGKILL')
    expect(await readFile(path, 'utf8')).toBe('old')
  })

  it('writes through a same-directory draft', async () => {
    const at = home()
    const path = join(at, 'file')
    let names: string[] = []
    await localDurableFiles.write(path, async draft => {
      names = readdirSync(at)
      await draft.writeFile('content')
    })
    expect(names).toHaveLength(1)
    expect(names[0]).toMatch(/\.draft$/u)
  })
})

describe('localDurableFiles.directory', () => {
  it.skipIf(process.platform === 'win32')('flushes the entries of a directory', async () => {
    const at = home()
    await expect(localDurableFiles.directory(at)).resolves.toBeUndefined()
  })
})

describe('probeDurableFiles', () => {
  it('records what the file system answers for a rename over an existing file', async () => {
    const at = home()
    const probe = await probeDurableFiles(at)
    expect(probe.renameOverExisting).toBe(true)
    expect(Number.isFinite(probe.datasyncMs)).toBe(true)
    expect(Number.isFinite(probe.fsyncMs)).toBe(true)
    expect(probe.directorySync).toBeTypeOf('string')
  })
})

describe('what one sync is priced at', () => {
  /** A clock that moves by the next cost at each sync: five syncs read it ten times. */
  function timed(costs: readonly number[]) {
    let at = 1000
    let synced = 0
    const sync = (): Promise<void> => {
      at += costs[synced] ?? 0
      synced += 1
      return Promise.resolve()
    }
    return { sync, now: () => at, synced: () => synced }
  }

  it('is the middle of five syncs, by size and not by how the numbers read', async () => {
    const run = timed([10, 9, 100, 1, 2])
    expect(await medianSyncMs(run.sync, run.now)).toBe(9)
    expect(run.synced()).toBe(5)
  })

  it('is not moved by one slow sync or one that cost nothing', async () => {
    const run = timed([4, 5000, 4, 0, 4])
    expect(await medianSyncMs(run.sync, run.now)).toBe(4)
  })
})
