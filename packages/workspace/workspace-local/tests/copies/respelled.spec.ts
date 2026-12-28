import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { createCopies } from '@omne-harness/workspace'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { InstanceAt, Toward } from '@omne-harness/workspace-contract'
import { linesOf } from './lines.ts'
import { ALICE, filesOf, line, op, put, world, type World } from './world.ts'

let here: World
let lines: ReturnType<typeof linesOf>
let root: string
let at: InstanceAt
let fee: Awaited<ReturnType<World['copyOf']>>
beforeEach(async () => {
  here = await world()
  lines = linesOf(here)
  ;({ root, at } = await here.shop())
  await put(root, { 'README.md': 'read\nme\n', 'Lib/one.ts': 'one\n', 'Lib/two.ts': 'two\n' })
  fee = await here.copyOf('fee', at)
})
afterEach(() => here.clear())

const respell = async (directory: string) => {
  await rename(join(directory, 'README.md'), join(directory, 'Readme.md'))
  await rename(join(directory, 'Lib'), join(directory, 'lib'))
}
const ofThese = async (directory: string) =>
  Object.keys(await filesOf(directory))
    .filter(path => /^(?:readme|lib)/iu.test(path))
    .toSorted()
const landed = async () => {
  const finished = await lines.land('fee', at)
  if (finished.kind !== 'ended' || finished.end.kind !== 'landed')
    throw new Error(JSON.stringify(finished))
  return finished.end.landing
}
const BEFORE = ['Lib/one.ts', 'Lib/two.ts', 'README.md']
const AFTER = ['Readme.md', 'lib/one.ts', 'lib/two.ts']

it('a name that is only spelled otherwise lands, is taken out, and is brought in again', async () => {
  await respell(fee.directory)
  await put(fee.directory, { 'lib/two.ts': 'two\nand fee\n' })
  const landing = await landed()
  expect(await ofThese(root)).toEqual(AFTER)
  expect(await filesOf(root)).toMatchObject({ 'lib/two.ts': 'two\nand fee\n' })
  let asked = 0
  const move = async (toward: Toward) => {
    const operation = op(`respell-${(asked += 1)}`)
    await here.service.landed.move(ALICE, { operation, landing, toward, by: null })
    await lines.work(at)
  }
  await move('out')
  expect(await ofThese(root)).toEqual(BEFORE)
  expect(await filesOf(root)).toMatchObject({ 'Lib/two.ts': 'two\n' })
  await move('in')
  expect(await ofThese(root)).toEqual(AFTER)
})

it('what a person spelled otherwise in the source comes into the copy, with what its agent wrote there', async () => {
  await respell(root)
  await put(fee.directory, { 'Lib/one.ts': 'one\nand fee\n' })
  await takesIn()
  expect(await ofThese(fee.directory)).toEqual(AFTER)
  await lines.land('fee', at)
  await landed()
  expect(await ofThese(root)).toEqual(AFTER)
  expect(await filesOf(root)).toMatchObject({ 'lib/one.ts': 'one\nand fee\n' })
})

const never = new AbortController().signal
const takesIn = (service: Pick<World['service'], 'takeIn'> = here.service) =>
  service.takeIn(ALICE, line('fee'), fee.copy, never)

type When = 'before' | 'midway' | 'after'

/** Whoever brings something into the copy dies at that write of it. */
const dyingAt = (write: number, when: When, writes = { made: 0 }) => {
  const contents = here.disk.contents
  const isDead = () => writes.made > write
  const die = () => {
    writes.made = write + 1
    throw new Error('dead')
  }
  return createCopies({
    ...here.deps,
    contents: {
      ...contents,
      write: async (at, asked) => {
        writes.made += 1
        if (isDead() || (writes.made === write && when === 'before')) die()
        const isLast = writes.made === write
        if (isLast && when === 'midway') here.disk.hooks.exchanged = async () => die()
        try {
          const answer = await contents.write(at, asked)
          return isLast ? die() : answer
        } finally {
          delete here.disk.hooks.exchanged
        }
      },
    },
  })
}
const STOPS = [1, 2, 3].flatMap(write =>
  (['before', 'midway', 'after'] as const).map(when => ({ write, when })),
)

it.each(STOPS.flatMap(stop => [stop, { ...stop, isBack: true }]))(
  'is not lost where what brings the new name into the copy stops $when write $write',
  async ({ write, when, isBack = false }: (typeof STOPS)[number] & { isBack?: boolean }) => {
    await rename(join(root, 'README.md'), join(root, 'Readme.md'))
    await put(root, { 'Readme.md': 'read\nus\n' })
    await takesIn(dyingAt(write, when))
    const readmesIn = async (directory: string) =>
      Object.keys(await filesOf(directory)).filter(name => /^readme/iu.test(name))
    // A disk that tells the two names apart has both between the two writes.
    expect(await readmesIn(fee.directory)).not.toEqual([])
    if (isBack) {
      await here.service.discard(ALICE, fee.copy)
      await here.service.bringBack(ALICE, fee.copy)
    } else await takesIn()
    await put(fee.directory, { 'src/mine.ts': 'mine\n' })
    await lines.land('fee', at)
    await lines.land('fee', at)
    expect(await filesOf(root)).toMatchObject({
      'Readme.md': 'read\nus\n',
      'src/mine.ts': 'mine\n',
    })
    expect(await readmesIn(root)).toEqual(['Readme.md'])
  },
)

it.each(['before a step', 'when it lands'])(
  'what its agent wrote in the file since what brings the new name stopped is there still: %s',
  async when => {
    await rename(join(root, 'README.md'), join(root, 'Readme.md'))
    await put(root, { 'Readme.md': 'read\nus\n' })
    await takesIn(dyingAt(1, 'before'))
    await put(fee.directory, { 'README.md': 'read\nmy own\n' })
    if (when === 'before a step') await takesIn()
    await lines.land('fee', at)
    expect(Object.values(await filesOf(fee.directory)).join('')).toContain('my own')
  },
)

it('what the file had before is not taken for what its agent wrote, when it stopped while the two were exchanged', async () => {
  await rename(join(root, 'README.md'), join(root, 'Readme.md'))
  await put(root, { 'Readme.md': 'read\nus\n' })
  await takesIn(dyingAt(2, 'midway'))
  await put(fee.directory, { 'Readme.md': 'read\nus, and me\n' })
  await takesIn()
  expect((await filesOf(fee.directory))['Readme.md']).toBe('read\nus, and me\n')
})
