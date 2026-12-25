import {
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
  type FileHandle,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { HeldDirectory } from '../../src/content-swap/held-directory.ts'
import { createKeptFiles } from '../../src/content-swap/kept-files.ts'
import {
  createSideClearing,
  type LeftoverDiagnostic,
} from '../../src/content-swap/side-clearing.ts'
import { sideNames } from '../../src/content-swap/side-names.ts'
import { failWith } from './held-faults.ts'

const sides = sideNames('note.md')
const limits = { overwrittenRetainedBytes: 256, overwrittenKeepMs: 10_000 }

let base: string
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'side-clearing-')))
})
afterEach(() => rm(base, { recursive: true, force: true }))

it('gives nothing up of what it set aside while a removal asked for may still be made', async () => {
  await writeFile(join(base, sides.held), 'theirs')
  const told: LeftoverDiagnostic[] = []
  const parent = {
    fold: (name: string) => name,
    whereabouts: async () => ({ path: base, isExact: true }),
    look: async (name: string) => stat(join(base, name), { bigint: true }),
    open: async (name: string, flags: number) => open(join(base, name), flags),
    mayTake: async () => undefined,
    isSettled: async () => false,
    remove: async () => {
      throw failWith('EIO')
    },
  } as unknown as HeldDirectory
  const clearing = createSideClearing({
    kept: createKeptFiles(join(base, 'kept'), limits),
    close: file => file.close(),
    diagnose: each => void told.push(each),
  })
  expect(await clearing.clear({ parent, sides })).toMatchObject({ uncleared: 'unavailable' })
  const ids = await readdir(join(base, 'kept'))
  expect(ids).toHaveLength(1)
  expect(told).toEqual([{ kind: 'leftoverSetAside', path: join(base, 'note.md'), kept: ids[0] }])
})

it('says when there is room again, not only when the oldest is let go', async () => {
  let now = 0
  const kept = createKeptFiles(join(base, 'kept'), limits, () => now)
  for (const [atMs, bytes] of [
    [100, 1],
    [200, 120],
    [300, 128],
    [400, 100],
  ] as const) {
    now = atMs
    const from = join(base, `${atMs}`)
    await writeFile(from, 'x'.repeat(bytes))
    const file: FileHandle = await open(from)
    await kept.keepAll(file, { path: from })
    await file.close()
  }
  expect(await kept.refusalFor(1n)).toEqual({ full: 'setAside', freesAtMs: 10_200 })
  now = 10_199
  expect(await kept.refusalFor(1n)).toEqual({ full: 'setAside', freesAtMs: 10_200 })
  now = 10_200
  expect(await kept.refusalFor(1n)).toBeUndefined()
})
