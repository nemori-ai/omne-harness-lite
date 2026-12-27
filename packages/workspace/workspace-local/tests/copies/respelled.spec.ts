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
  await here.service.takeIn(ALICE, line('fee'), fee.copy, new AbortController().signal)
  expect(await ofThese(fee.directory)).toEqual(AFTER)
  await lines.land('fee', at)
  await landed()
  expect(await ofThese(root)).toEqual(AFTER)
  expect(await filesOf(root)).toMatchObject({ 'lib/one.ts': 'one\nand fee\n' })
})

it('is not lost where what brings the new name into the copy stops between the old and the new one', async () => {
  await rename(join(root, 'README.md'), join(root, 'Readme.md'))
  const { contents } = here.deps
  const dying = createCopies({
    ...here.deps,
    contents: {
      ...contents,
      write: async (at, asked) => {
        if (asked.kind === 'put') throw new Error('dead')
        return contents.write(at, asked)
      },
    },
  })
  const never = new AbortController().signal
  expect(await dying.takeIn(ALICE, line('fee'), fee.copy, never)).toMatchObject({
    kind: 'unavailable',
  })
  expect(Object.keys(await filesOf(fee.directory))).not.toContain('Readme.md')
  await here.service.discard(ALICE, fee.copy)
  await here.service.bringBack(ALICE, fee.copy)
  await put(fee.directory, { 'src/mine.ts': 'mine\n' })
  await lines.land('fee', at)
  await lines.land('fee', at)
  expect(await filesOf(root)).toMatchObject({ 'Readme.md': 'read\nme\n', 'src/mine.ts': 'mine\n' })
})
