import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt, LandingEnd } from '@omne-harness/workspace-contract'
import type { Instant } from './disk.ts'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { filesOf, put, type Files, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
beforeEach(async () => {
  ;({ here, lines, root, at, fee } = await smallShop())
})
afterEach(() => here.clear())

const settled = async () => {
  const answer = await lines.land('fee', at)
  if (answer.kind !== 'ended') throw new Error(JSON.stringify(answer))
  return answer.end
}
async function untilLanded(isSaidAgain: (end: LandingEnd) => boolean = () => false) {
  for (let times = 0; times < 4; times += 1) {
    const end = await settled()
    expect(isSaidAgain(end), JSON.stringify(end)).toBe(false)
    if (end.kind === 'landed') return
  }
  throw new Error('it never lands')
}

const FILE = 'src/cart.ts'
const instead = async (of: string, { [FILE]: file, ...files }: Files) => {
  if (file === undefined) await rm(join(of, FILE), { force: true })
  await put(of, file === undefined ? files : { ...files, [FILE]: file })
}
const directory: Files = {
  [`${FILE}/index.ts`]: 'index\n',
  [`${FILE}/deep/more.ts`]: 'more\n',
}

describe('a file on one side and a directory by that name on the other', () => {
  const ways: readonly (readonly [string, boolean, Files, Files])[] = [
    ['the source made a directory of it', false, { [FILE]: withLine(2, 'fee') }, directory],
    ['the copy made a directory of it', false, directory, { [FILE]: withLine(2, 'theirs') }],
    ['both made it, and the copy a file', true, { [FILE]: 'fee\n' }, directory],
    ['both made it, and the copy a directory', true, directory, { [FILE]: 'theirs\n' }],
  ]
  it.each(ways)(
    'clash as one, and neither loses a word: %s',
    async (_, isNew, ofCopy, ofSource) => {
      if (isNew) {
        await put(root, { [FILE]: null })
        await put(fee.directory, { 'src/fee.ts': 'fee\n' })
        await settled()
        await settled()
      }
      await instead(fee.directory, ofCopy)
      await instead(root, { ...ofSource, 'src/other.ts': 'by a person\n' })
      const [copy, source] = [await filesOf(fee.directory), await filesOf(root)]
      const met = Object.keys({ ...ofCopy, ...ofSource }).toSorted()
      expect(await settled()).toMatchObject({
        kind: 'sent-back',
        rework: {
          kind: 'clashing',
          count: met.length,
          clashes: met.map(path => ({ path, kind: 'file-and-directory', inCopy: 'own' })),
        },
      })
      const beside = { 'src/other.ts': 'by a person\n' }
      expect(await filesOf(fee.directory)).toEqual({ ...copy, ...beside })
      expect(await filesOf(root)).toEqual(source)

      await settled()
      expect(await filesOf(fee.directory)).toEqual({ ...copy, ...beside })
      expect(await filesOf(root)).toEqual(source)

      await rename(join(fee.directory, FILE), join(fee.directory, 'src/mine'))
      await untilLanded()
      const moved = Object.entries(ofCopy).map(([path, text]) => [
        path.replace(FILE, 'src/mine'),
        text,
      ])
      const both = { ...source, ...Object.fromEntries(moved) }
      expect(await filesOf(root)).toMatchObject(both)
      expect(await filesOf(fee.directory)).toMatchObject({ ...both, ...ofSource })
    },
  )

  it('is no clash where only one of them touched it', async () => {
    await instead(root, directory)
    await put(fee.directory, { 'src/fee.ts': 'fee\n' })
    await untilLanded()
    expect(await filesOf(fee.directory)).toEqual(await filesOf(root))
    expect(await filesOf(root)).toMatchObject(directory)
  })
})

it.each([withLine(2, 'fee'), null])(
  'leaves the directory a person made where what they wrote just before was put aside, whatever landed there (%#)',
  async ofCopy => {
    await put(fee.directory, { [FILE]: ofCopy })
    let isDone = false
    here.disk.hooks.between = async ({ path, file }: Instant) => {
      if (path === FILE && !isDone) await writeFile(file, 'a person\n')
    }
    here.disk.hooks.after = async ({ path }: Instant) => {
      if (path !== FILE || isDone) return
      isDone = true
      await instead(root, directory)
    }
    const met = { path: FILE, putAside: 'kept-1', inCopy: 'own' }
    expect(await settled()).toMatchObject({
      rework: { kind: 'clashing', clashes: expect.arrayContaining([expect.objectContaining(met)]) },
    })
    expect(await filesOf(root)).toMatchObject(directory)
    if (ofCopy !== null) await rename(join(fee.directory, FILE), join(fee.directory, 'src/mine.ts'))
    await untilLanded(end => JSON.stringify(end).includes(met.putAside))
    expect(await filesOf(root)).toMatchObject({
      ...directory,
      ...(ofCopy !== null && { 'src/mine.ts': ofCopy }),
    })
  },
)

it('takes no file of the source for removed, though the copy has a directory there that it ignores', async () => {
  await put(root, { 'way/a.md': 'a\n' })
  await put(fee.directory, { 'src/fee.ts': 'fee\n' })
  await untilLanded()
  await put(fee.directory, { '.gitignore': 'way/\n', 'src/fee.ts': 'and more\n' })
  await rm(join(root, 'way'), { recursive: true })
  await put(root, { way: 'a file now\n' })
  await untilLanded()
  await put(fee.directory, { 'src/fee.ts': 'and more again\n' })
  await untilLanded()
  expect(await filesOf(root)).toMatchObject({ way: 'a file now\n' })
})
