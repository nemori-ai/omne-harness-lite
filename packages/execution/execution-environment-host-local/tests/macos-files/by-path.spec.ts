import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createFlags,
  readFlags,
  type HeldDirectory,
} from '../../src/content-swap/held-directory.ts'
import { hold } from '../../src/macos-files/held-directory.ts'
import { createHostFilesEngine, type HostFileDiagnostic } from '../../src/host-files.ts'
import { at, text } from '../content-swap/changing.ts'
import { volumeOf } from './volume.ts'

const around = vi.hoisted(() => ({
  before: undefined as (() => Promise<void>) | undefined,
  after: undefined as (() => Promise<void>) | undefined,
  when: undefined as ((path: unknown) => boolean) | undefined,
}))

vi.mock('node:fs/promises', async original => {
  const actual = await original<typeof import('node:fs/promises')>()
  const once = async (when: 'before' | 'after') => {
    const run = around[when]
    around[when] = undefined
    await run?.()
  }
  const watched =
    <A extends readonly unknown[], T>(does: (...given: A) => Promise<T>) =>
    async (...given: A): Promise<T> => {
      const isWanted = around.when?.(given[0]) !== false
      if (isWanted) await once('before')
      const answer = await does(...given)
      if (isWanted) await once('after')
      return answer
    }
  return {
    ...actual,
    open: watched(actual.open),
    readdir: watched(actual.readdir),
    mkdir: watched(actual.mkdir as (path: string) => Promise<string | undefined>),
  }
})

/** Where no file is found by its number, so a directory is found by its path at every use of it. */
describe('a directory held open on ExFAT', { skip: process.platform !== 'darwin' }, () => {
  let volume: Awaited<ReturnType<typeof volumeOf>> | undefined
  let base: string
  let held: HeldDirectory

  beforeAll(async () => {
    volume = await volumeOf('ExFAT')
  }, 60_000)
  afterAll(() => volume?.dispose(), 60_000)

  beforeEach(async ({ onTestFinished, task }) => {
    base = join(volume!.path, task.id)
    for (const [name, text] of [
      ['ours', 'ours'],
      ['theirs', 'theirs'],
    ] as const) {
      await mkdir(join(base, name), { recursive: true })
      await writeFile(join(base, name, 'note'), text)
      await mkdir(join(base, name, 'inner'))
      await writeFile(join(base, name, 'inner', name), text)
    }
    held = await hold(join(base, 'ours'), { followLast: true })
    onTestFinished(() => {
      around.when = undefined
      return held.close()
    })
  })

  const swap = async () => {
    await rename(join(base, 'ours'), join(base, 'away'))
    await rename(join(base, 'theirs'), join(base, 'ours'))
  }
  const swapBack = async () => {
    await rename(join(base, 'ours'), join(base, 'theirs'))
    await rename(join(base, 'away'), join(base, 'ours'))
  }

  const uses: Readonly<Record<string, () => Promise<unknown>>> = {
    'opens a file': async () => {
      const file = await held.open('note', readFlags)
      const text = await file.readFile('utf8')
      await file.close()
      return text
    },
    'makes a file': async () => (await held.open('new', createFlags)).close(),
    'enters a directory': async () => {
      const inner = await held.enter('inner')
      const names = (await inner.names()).map(String)
      await inner.close()
      return names
    },
    'lists its names': () => held.names(),
  }

  it.each(Object.entries(uses))(
    'is not taken for the one put in its place at the moment it %s',
    async (_, use) => {
      around.before = swap
      await expect(use()).rejects.toMatchObject({ code: 'ESTALE' })
    },
  )

  it.each(['a file', 'a directory'])(
    'tells of %s made in the one put in its place, which stays there with nothing in it',
    async what => {
      const told: HostFileDiagnostic[] = []
      const files = createHostFilesEngine({
        diagnose: each => void told.push(each),
      }).facilityFor('a')
      const [ours, path] = [join(base, 'ours'), join(base, 'ours', 'new')]
      const request = { ...(await at(ours)), path }
      around.when = name => String(name).endsWith('/new')
      around.before = swap
      const answer = await (what === 'a file'
        ? files.write({ ...request, mode: 'create', bytes: text('ours') })
        : files.mkdir({ ...request, parents: false }))
      expect(answer).not.toMatchObject({ kind: 'done' })
      expect(told).toEqual([{ kind: 'madeElsewhere', path, requestId: 'r' }])
      if (what === 'a file') expect((await stat(path)).size).toBe(0)
      else expect(await readdir(path)).toEqual([])
    },
  )

  it('is not taken for the one that was in its place for no longer than that', async () => {
    around.before = swap
    around.after = swapBack
    await expect(uses['opens a file']?.()).rejects.toMatchObject({ code: 'ESTALE' })
    expect(await readFile(join(base, 'ours', 'note'), 'utf8')).toBe('ours')
    expect(await uses['opens a file']?.()).toBe('ours')
    const names = await readdir(join(base, 'ours'))
    expect(names.filter(name => !name.startsWith('._')).sort()).toEqual(['inner', 'note'])
  })
})
