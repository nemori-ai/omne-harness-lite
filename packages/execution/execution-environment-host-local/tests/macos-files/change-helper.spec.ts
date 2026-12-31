import { EventEmitter } from 'node:events'
import { chmod, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeldDirectory } from '../../src/content-swap/held-directory.ts'
import {
  askOnce,
  CHANGE_HELPERS,
  startChangeHelper,
  type ChangeHelper,
} from '../../src/macos-files/change-helper.ts'
import { heldAs } from '../../src/macos-files/held-as.ts'
import { hold } from '../../src/macos-files/held-directory.ts'
import { takeTurns } from '../../src/macos-files/name-turns.ts'
import { at, bench, clear, filesOf } from '../content-swap/changing.ts'

const swapped = vi.hoisted(() => ({
  program: undefined as string | undefined,
  spawn: undefined as (() => unknown) | undefined,
  spoiled: [] as string[],
}))

vi.mock('../../src/macos-files/helper-program.ts', async original => {
  const { filesHelper } = await original<typeof import('../../src/macos-files/helper-program.ts')>()
  const instead = async () =>
    swapped.program === undefined ? filesHelper() : { kind: 'ready', path: swapped.program }
  return {
    filesHelper: Object.assign(instead, {
      spoiled: async (path: string) => void swapped.spoiled.push(path),
    }),
  }
})

vi.mock('node:child_process', async original => {
  const actual = await original<typeof import('node:child_process')>()
  return {
    ...actual,
    spawn: (...given: Parameters<typeof actual.spawn>) =>
      swapped.spawn === undefined ? actual.spawn(...given) : swapped.spawn(),
  }
})

describe('the helper of a change', { skip: process.platform !== 'darwin' }, () => {
  let base: string

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'change-helper-')))
  })
  afterEach(async () => {
    swapped.program = swapped.spawn = undefined
    swapped.spoiled = []
    await rm(base, { recursive: true, force: true })
  })

  async function program(text: string): Promise<string> {
    const path = join(base, 'program')
    await writeFile(path, text)
    await chmod(path, 0o755)
    return path
  }

  async function realProgram(): Promise<string> {
    const { filesHelper } = await vi.importActual<
      typeof import('../../src/macos-files/helper-program.ts')
    >('../../src/macos-files/helper-program.ts')
    const real = await filesHelper()
    if (real.kind !== 'ready') throw new Error(real.missing)
    return real.path
  }

  const starts = async () => {
    const helper = await startChangeHelper(200)
    helper?.end()
    return helper !== undefined
  }

  it('gives back its room when it cannot be started, however often', async () => {
    swapped.program = await program('no program at all')
    for (let time = 0; time <= CHANGE_HELPERS; time++) expect(await starts()).toBe(false)
    swapped.program = undefined
    swapped.spawn = () => {
      throw new TypeError('no descriptors')
    }
    for (let time = 0; time <= CHANGE_HELPERS; time++) expect(await starts()).toBe(false)
    swapped.spawn = () => {
      const child = new EventEmitter()
      setTimeout(() => child.emit('error', new Error('no descriptors')), 0)
      return child
    }
    for (let time = 0; time <= CHANGE_HELPERS; time++) expect(await starts()).toBe(false)
    swapped.spawn = undefined
    expect(await starts()).toBe(true)
  })

  it('says which program was no good, and says so of none for want of descriptors', async () => {
    const bad = (swapped.program = await program('no program at all'))
    expect(await starts()).toBe(false)
    expect(swapped.spoiled).toEqual([bad, bad])
    swapped.spawn = () => {
      const child = new EventEmitter()
      const error = Object.assign(new Error('spawn EMFILE'), { code: 'EMFILE' })
      setTimeout(() => child.emit('error', error), 0)
      return child
    }
    expect(await starts()).toBe(false)
    expect(swapped.spoiled).toHaveLength(2)
  })

  it('knows whether what it was asked last may still be done: not while it is ended and not yet gone', async () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      // In the middle of a call to the disk that it cannot be taken out of.
      kill: () => void setTimeout(() => child.emit('close'), 100),
    })
    swapped.spawn = () => {
      setTimeout(() => child.emit('spawn'), 0)
      return child
    }
    const helper = await startChangeHelper(5_000)
    if (helper === undefined) throw new Error('no helper')
    expect(await helper.isSettled(0)).toBe(true)
    helper.kill()
    expect(await helper.isSettled(10)).toBe(false)
    expect(await helper.isSettled(5_000)).toBe(true)
  })

  it('removes a tree of more directories than it may have open', async () => {
    const b = await bench()
    try {
      const tree = join(b.dir, 'tree')
      for (let index = 0; index < 60; index++) {
        await mkdir(join(tree, `d${index}`), { recursive: true })
        await writeFile(join(tree, `d${index}`, 'file'), 'text')
      }
      const own = await startChangeHelper(5_000)
      own?.end()
      swapped.program = await program(`#!/bin/sh\nulimit -n 40\nexec '${await realProgram()}'\n`)
      const answer = await filesOf(b).remove({ ...(await at(tree)), recursive: true })
      expect(answer).toMatchObject({ kind: 'done' })
      expect(await readdir(b.dir)).toEqual([])
    } finally {
      await clear(b)
    }
  })

  it('answers each call with its own answer, also after one of a path with a line in it', async () => {
    const odd = join(base, 'two\nlines')
    await mkdir(odd)
    const held = await hold(odd, { followLast: true })
    const { id, here } = heldAs(held)
    try {
      const answers = await askOnce(async helper => {
        const path = helper.call('path', id, here).catch((error: { code: string }) => error)
        return JSON.stringify(await Promise.all([path, helper.call('way', id, here)]))
      }, 5_000)
      expect(JSON.parse(answers ?? '')).toMatchObject([{ code: 'EILSEQ' }, 'exchange'])
    } finally {
      await held.close()
    }
  })

  describe('that has had its turns for too long', () => {
    let parent: HeldDirectory
    beforeEach(async () => {
      parent = await hold(base, { followLast: true })
    })
    afterEach(() => parent.close())

    it('says of a directory whether what was asked there last may still be done, as its helper does', async () => {
      expect(await parent.isSettled()).toBe(true)
      const own = heldAs(parent)
      let isGone = false
      own.helper = { isSettled: async () => isGone } as unknown as ChangeHelper
      expect(await parent.isSettled()).toBe(false)
      isGone = true
      expect(await parent.isSettled()).toBe(true)
      own.helper = undefined
    })

    it('is ended: it changes nothing more, others get the name, and who waits is told', async () => {
      await writeFile(join(base, 'a'), 'A')
      const turns = await takeTurns([{ parent, tag: 'a' }], 5_000, 100)
      if (turns === undefined) throw new Error('no turns')
      await turns.over
      await expect(parent.remove('a')).rejects.toMatchObject({ code: 'ECANCELED' })
      expect(await readdir(base)).toEqual(['a'])
      turns.release()
      const next = await takeTurns([{ parent, tag: 'a' }], 1_000)
      await parent.remove('a')
      next?.release()
      expect(await readdir(base)).toEqual([])
    })
  })
})
