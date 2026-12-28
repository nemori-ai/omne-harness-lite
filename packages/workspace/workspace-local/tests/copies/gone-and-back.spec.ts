import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createCopies } from '@omne-harness/workspace'
import type { Checkpoints, InstanceAt } from '@omne-harness/workspace-contract'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { linesOf } from './lines.ts'
import { ALICE, filesOf, git, line, put, world, type World } from './world.ts'

let here: World
let lines: ReturnType<typeof linesOf>
let root: string
let at: InstanceAt
let fee: Awaited<ReturnType<World['copyOf']>>
beforeEach(async () => {
  here = await world()
  lines = linesOf(here)
  ;({ root, at } = await here.shop())
  fee = await here.copyOf('fee', at)
})
afterEach(() => here.clear())

const MINE = { 'src/mine.ts': 'not landed yet\n' }
type Method = 'takeDown' | 'lay' | 'leaveOut' | 'record' | 'moveIn'
type Instead = (real: () => Promise<unknown>) => Promise<unknown>

/** Another process that does the same work, with one thing of the disk done its own way. */
function another(over: Partial<Record<Method, Instead>>) {
  const { copies } = here.deps
  const checkpointsOf = (workspace: string) => {
    const real = copies.checkpointsOf(workspace) as Checkpoints & Record<string, unknown>
    const changed = Object.entries(over).map(([name, instead]) => [
      name,
      (...given: unknown[]) =>
        instead(() => (real[name] as (...all: unknown[]) => Promise<unknown>)(...given)),
    ])
    return { ...real, ...Object.fromEntries(changed) } as Checkpoints
  }
  return createCopies({ ...here.deps, copies: { ...copies, checkpointsOf } })
}
type Service = ReturnType<typeof another>

/** Runs until it comes to that, and never on from there: its process is gone. */
const diesAt = (
  method: Method,
  begin: (service: Service) => Promise<unknown>,
  before: Instead,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const stopped = async (real: () => Promise<unknown>) => {
      await before(real)
      resolve()
      return new Promise(() => {})
    }
    begin(another({ [method]: stopped })).then(
      () => reject(new Error('it did not come to that')),
      reject,
    )
  })
const back = () => here.service.bringBack(ALICE, fee.copy)
const half = () => rm(join(fee.directory, 'src'), { recursive: true })
const landed = async () => {
  const finished = await lines.land('fee', at)
  return finished.kind === 'ended' ? finished.end.kind : finished.kind
}

describe('a copy whose directory was half gone when the process stopped', () => {
  const discarded = async () => {
    await put(fee.directory, MINE)
    await diesAt('takeDown', service => service.discard(ALICE, fee.copy), half)
  }

  it('has what it had last, and not what was left of it', async () => {
    await discarded()
    await here.service.tidy()
    expect(existsSync(fee.directory)).toBe(false)
    expect(await back()).toEqual({ kind: 'open' })
    expect(await filesOf(fee.directory)).toMatchObject({
      ...MINE,
      'src/price.ts': 'price, not committed\n',
    })
  })

  it('is laid out anew when it is wanted back at once, before anybody cleared away', async () => {
    await discarded()
    expect(await back()).toEqual({ kind: 'open' })
    expect(await filesOf(fee.directory)).toMatchObject({
      ...MINE,
      'src/price.ts': 'price, not committed\n',
    })
  })

  it('takes nothing out of the source that its agent never touched, once its line works on', async () => {
    await put(fee.directory, { 'src/new.ts': 'by fee\n' })
    expect(await landed()).toBe('landed')
    const before = await filesOf(root)
    here.clock.now += 1
    await diesAt('takeDown', service => service.tidy(), half)
    await here.service.tidy()
    expect(await here.service.beginRound(ALICE, line('fee'), 'round')).toBe('reopened')
    await put(fee.directory, { 'note.md': 'n\n' })
    expect(await landed()).toBe('landed')
    expect(await filesOf(root)).toEqual({ ...before, 'note.md': 'n\n' })
  })
})

describe('a copy that was half brought back when the process stopped', () => {
  const stopped = async (method: Method) => {
    await put(fee.directory, MINE)
    await here.service.discard(ALICE, fee.copy)
    await diesAt(
      method,
      service => service.bringBack(ALICE, fee.copy),
      real => real(),
    )
  }

  it.each(['lay', 'leaveOut', 'moveIn'] as const)(
    'is whole when it is asked for once more after a stop past %s, and its work lands',
    async method => {
      await stopped(method)
      expect(await back()).toEqual({ kind: 'open' })
      expect(await filesOf(fee.directory)).toMatchObject(MINE)
      expect(await landed()).toBe('landed')
      expect(await filesOf(root)).toMatchObject({
        ...MINE,
        'src/price.ts': 'price, not committed\n',
      })
      expect((await git(root, 'worktree', 'list')).split('\n')).toHaveLength(2)
      expect(await readdir(join(here.base, 'copies'))).toEqual([fee.copy])
    },
  )

  it('keeps what it had last while it is cleared away, and can still be brought back', async () => {
    await stopped('lay')
    const { last } = await here.recordOf(fee.copy)
    here.clock.now += 11 * 60_000
    expect(await here.service.tidy()).toMatchObject({ owed: 0 })
    expect(existsSync(join(fee.directory, '..'))).toBe(false)
    here.clock.now -= 11 * 60_000
    expect((await here.recordOf(fee.copy)).last).toBe(last)
    expect(await back()).toEqual({ kind: 'open' })
    expect(await filesOf(fee.directory)).toMatchObject(MINE)
  })
})

it('asked for twice at once, by whichever process, it is brought back whole, once', async () => {
  await put(fee.directory, MINE)
  await here.service.discard(ALICE, fee.copy)
  const answers = await Promise.all([back(), back()])
  expect(answers.map(({ kind }) => kind).toSorted()).toEqual(['no-change', 'open'])
  expect(await filesOf(fee.directory)).toMatchObject(MINE)

  await here.service.discard(ALICE, fee.copy)
  let second: unknown
  const first = another({
    lay: async real => {
      const laid = await real()
      second ??= await back()
      return laid
    },
  })
  const answer = await first.bringBack(ALICE, fee.copy)
  expect(second).toEqual({ kind: 'open' })
  expect(answer).toEqual({ kind: 'no-change' })
  expect(await filesOf(fee.directory)).toMatchObject(MINE)
  expect(await landed()).toBe('landed')
  expect(await filesOf(root)).toMatchObject(MINE)
})

it('one that is slow to take it away leaves alone what was laid out there meanwhile', async () => {
  await put(fee.directory, MINE)
  const slow = another({
    takeDown: async real => {
      expect(await back()).toEqual({ kind: 'open' })
      return real()
    },
  })
  await slow.discard(ALICE, fee.copy)
  expect(await filesOf(fee.directory)).toMatchObject(MINE)
  expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'open' })
  expect(await landed()).toBe('landed')
})

it('has what was written until it was recorded last, though that was after it was closed', async () => {
  let isFirst = true
  const slow = another({
    record: async real => {
      const recorded = await real()
      if (isFirst) await put(fee.directory, { 'src/late.ts': 'a command wrote this\n' })
      isFirst = false
      return recorded
    },
  })
  await slow.discard(ALICE, fee.copy)
  expect(await back()).toEqual({ kind: 'open' })
  expect(await filesOf(fee.directory)).toHaveProperty(['src/late.ts'])
})

describe('what is brought along beside the checkpoint, once the copy is brought back', () => {
  const settings = { copies: { bring: ['fix', '.env'] } }
  beforeEach(async () => {
    await put(root, {
      '.gitignore': '.env\n.omne.local\n*.bin\n',
      '.omne/workspace.json': JSON.stringify(settings),
      'fix/a.txt': 'a\n',
      'fix/one.bin': 'one\n',
      'fix/deep/two.bin': 'two\n',
    })
    await here.service.discard(ALICE, fee.copy)
    fee = await here.copyOf('gee', at)
  })
  const ofFix = async () =>
    Object.keys(await filesOf(fee.directory)).filter(each => /fix/.test(each))

  it('is what the source ignores now: what is new there comes by the next look at it, and lands again', async () => {
    await here.service.discard(ALICE, fee.copy)
    await put(root, { 'fix/new.txt': 'a person made this\n', 'fix/three.bin': 'three\n' })
    expect(await back()).toEqual({ kind: 'open' })
    expect(await ofFix()).toEqual(['fix/a.txt', 'fix/deep/two.bin', 'fix/one.bin', 'fix/three.bin'])
    await here.service.takeIn(ALICE, line('gee'), fee.copy, new AbortController().signal)
    const both = { 'fix/new.txt': 'a person made this\nand gee went on\n' }
    await put(fee.directory, both)
    expect(await lines.land('gee', at)).toMatchObject({ end: { rework: { kind: 'brought-in' } } })
    expect(await lines.land('gee', at)).toMatchObject({ kind: 'ended', end: { kind: 'landed' } })
    expect(await filesOf(root)).toMatchObject(both)
  })

  it('does not come again if its agent had removed it', async () => {
    await rm(join(fee.directory, 'fix/deep'), { recursive: true })
    await rm(join(fee.directory, '.env'))
    await rm(join(fee.directory, 'fix/a.txt'))
    for (let times = 2; times > 0; times -= 1) {
      await here.service.discard(ALICE, fee.copy)
      expect(await back()).toEqual({ kind: 'open' })
      expect(await ofFix()).toEqual(['fix/one.bin'])
      expect(existsSync(join(fee.directory, '.env'))).toBe(false)
    }
    expect(await lines.land('gee', at)).toMatchObject({ kind: 'ended', end: { kind: 'landed' } })
    expect(existsSync(join(root, 'fix/a.txt'))).toBe(false)
    expect(await filesOf(root)).toMatchObject({ '.env': 'KEY=1\n', 'fix/deep/two.bin': 'two\n' })
  })
})

it.each([
  [1, 'after it was found to be done with'],
  [2, 'right before it is closed'],
])(
  'one that would close by itself keeps the repository that comes to be there, at look %i: %s',
  async nth => {
    here.clock.now += 16 * 60_000
    let looks = 0
    const service = another({
      async record(real) {
        const recorded = await real()
        if ((looks += 1) !== nth) return recorded
        await put(fee.directory, { 'inner/kept.ts': 'kept\n' })
        await git(join(fee.directory, 'inner'), 'init', '--quiet')
        return recorded
      },
    })
    await service.tidy()
    await here.service.tidy()
    await here.service.beginRound(ALICE, line('fee'), 'next')
    expect((await here.recordOf(fee.copy)).state.kind).toBe('open')
    expect(existsSync(join(fee.directory, 'inner/kept.ts'))).toBe(true)
  },
)
