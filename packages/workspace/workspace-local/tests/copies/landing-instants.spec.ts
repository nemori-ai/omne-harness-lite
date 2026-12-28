import { chmod, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt, RelativePath } from '@omne-harness/workspace-contract'
import type { Instant } from './disk.ts'
import { dyingAt } from './lines.ts'
import { DONE, smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, filesOf, line, put, type World } from './world.ts'

let here: World
let lines: SmallShop['lines']
let root: string
let at: InstanceAt
let fee: SmallShop['fee']
let shop: SmallShop
beforeEach(async () => {
  shop = await smallShop()
  ;({ here, lines, root, at, fee } = shop)
})
afterEach(() => here.clear())

const CART = 'src/cart.ts'
const BOTH = withLine(8, 'a person', withLine(2, 'fee'))
const untilLanded = async () => {
  for (let times = 0; times < 4; times += 1) {
    const { end } = (await lines.land('fee', at)) as { end?: { kind: string } }
    if (end?.kind === 'landed') return
  }
  throw new Error('it never landed')
}

describe('what a person writes in the instant of the write to the source is never lost', () => {
  it('when what was put aside cannot be read at first', async () => {
    await put(fee.directory, DONE)
    shop.inInstantOf(CART, withLine(8, 'a person'))
    let times = 0
    const { contents } = here.deps
    const landings = here.landings({
      contents: {
        ...here.disk.contents,
        ...contents,
        readOverwritten: async (...asked) =>
          (times += 1) === 1
            ? { kind: 'unavailable', diagnostic: 'once' }
            : here.disk.contents.readOverwritten(...asked),
      },
    })
    await lines.finish('fee', 'one')
    expect((await lines.work(at, landings)).at(-1)).toMatchObject({ kind: 'hindered' })
    await lines.work(at, landings)
    await untilLanded()
    expect((await filesOf(root))[CART]).toBe(BOTH)
  })

  it.each(Array.from({ length: 22 }, (_, nth) => nth + 1))(
    'and what no merge brings together with what they wrote after it is told, though it stops at %i',
    async nth => {
      await put(fee.directory, { [CART]: withLine(2, 'fee') })
      shop.inInstantOf(CART, withLine(8, 'a person'))
      here.disk.hooks.after = async instant => {
        if (instant.path !== CART || !instant.file.startsWith(root)) return
        delete here.disk.hooks.after
        await put(root, { [CART]: withLine(8, 'the same person, later', withLine(2, 'fee')) })
      }
      await lines.finish('fee', 'one')
      await lines.work(at, dyingAt(here, nth).landings)
      await lines.work(at)
      const { copies } = await lines.finish('fee', 'one')
      const both = await Promise.all([root, fee.directory].map(filesOf))
      const isThere = both.some(files => /^a person$/mu.test(files[CART]!))
      const isTold = JSON.stringify(copies[0]?.finished).includes('"putAside":"kept-1"')
      expect([nth, isThere || isTold]).toEqual([nth, true])
    },
  )

  it('nor what the line did, though it is to take in what is there before its next step', async () => {
    await put(fee.directory, { [CART]: withLine(2, 'fee') })
    shop.inInstantOf(CART, withLine(8, 'a person'))
    expect(await lines.land('fee', at)).toMatchObject({ end: { kind: 'sent-back' } })
    expect((await here.recordOf(fee.copy)).state).toEqual({ kind: 'rework', isPartly: true })
    await put(root, { 'src/other.ts': 'other\n' })
    const never = new AbortController().signal
    expect(await here.service.takeIn(ALICE, line('fee'), fee.copy, never)).toEqual({
      kind: 'nothing',
    })
    await untilLanded()
    expect((await filesOf(root))[CART]).toBe(BOTH)
    expect((await filesOf(fee.directory))['src/other.ts']).toBe('other\n')
  })

  it('when it went into what the system had put there and took back', async () => {
    await put(fee.directory, DONE)
    let isDone = false
    here.disk.hooks.before = async (instant: Instant) => {
      if (isDone || instant.path !== CART) return
      isDone = true
      const bytes = Buffer.from(withLine(5, 'into the new one', withLine(2, 'fee')))
      here.disk.kept.set('crossed', { path: instant.file, bytes, atMs: here.clock.now })
      await writeFile(instant.file, withLine(8, 'a person'))
      return {
        kind: 'conflict',
        path: CART as RelativePath,
        present: null,
        overwritten: 'crossed',
      }
    }
    await untilLanded()
    expect((await filesOf(root))[CART]).toBe(withLine(5, 'into the new one', BOTH))
    expect((await shop.takenBack())[CART]).toBe(
      withLine(5, 'into the new one', withLine(8, 'a person')),
    )
  })
})

it('what the system had ready to put there when it stopped is nobody else, whatever may be run', async () => {
  await put(fee.directory, { [CART]: withLine(2, 'fee') })
  await chmod(join(fee.directory, CART), 0o755)
  await lines.finish('fee', 'one')
  await lines.work(at, dyingAt(here, 1, true).landings)
  await writeFile(join(root, 'src/.omne-held-0-cart.ts'), withLine(2, 'fee'))
  await put(root, { [CART]: withLine(8, 'a person') })
  expect(await lines.land('fee', at)).toMatchObject({ end: { isInPlace: false } })
  await untilLanded()
  expect((await filesOf(root))[CART]).toBe(BOTH)
  expect((await stat(join(root, CART))).mode & 0o100).not.toBe(0)
  expect(await shop.landings()).toMatchObject([{ putAside: [] }])
})

describe('what is written in the copy in the instant something comes into it stays there', () => {
  const agentWrites = (text: string) => {
    let isDone = false
    here.disk.hooks.between = async ({ file, path }: Instant) => {
      if (isDone || path !== CART || !file.startsWith(fee.directory)) return
      isDone = true
      await writeFile(file, text)
    }
    return () => isDone
  }
  beforeEach(async () => {
    await put(fee.directory, { [CART]: withLine(2, 'fee') })
    await put(root, { [CART]: withLine(8, 'theirs') })
  })

  it('with what came, where both go together', async () => {
    agentWrites(withLine(5, 'late', withLine(2, 'fee')))
    const all = withLine(8, 'theirs', withLine(5, 'late', withLine(2, 'fee')))
    await lines.land('fee', at)
    expect((await filesOf(fee.directory))[CART]).toBe(all)
    await untilLanded()
    expect((await filesOf(root))[CART]).toBe(all)
  })

  it('as it was written, where they do not', async () => {
    agentWrites(withLine(8, 'late', withLine(2, 'fee')))
    await lines.land('fee', at)
    expect((await filesOf(fee.directory))[CART]).toBe(withLine(8, 'late', withLine(2, 'fee')))
    expect(await lines.land('fee', at)).toMatchObject({
      end: { kind: 'sent-back', rework: { kind: 'clashing', count: 1 } },
    })
  })

  it('whenever the one who lands stops', { tags: ['slow'], timeout: 120_000 }, async () => {
    for (let nth = 1; ; nth += 1) {
      const wrote = agentWrites(withLine(5, 'late', withLine(2, 'fee')))
      await lines.finish('fee', 'one')
      const dying = dyingAt(here, nth)
      await lines.work(at, dying.landings)
      delete here.disk.hooks.between
      await lines.work(at)
      await untilLanded()
      const cart = (await filesOf(root))[CART]
      expect([nth, cart]).toEqual([nth, expect.stringContaining('theirs')])
      expect([nth, cart?.includes('late')]).toEqual([nth, wrote()])
      if (!dying.isDead()) break
      await here.clear()
      shop = await smallShop()
      ;({ here, lines, root, at, fee } = shop)
      await put(fee.directory, { [CART]: withLine(2, 'fee') })
      await put(root, { [CART]: withLine(8, 'theirs') })
    }
  })
})

it('leaves a directory with something in it that nobody is told of, though a file of that name came', async () => {
  await put(root, { 'way/a.md': 'a\n', '.gitignore': '*.log\n' })
  await put(fee.directory, { 'src/fee.ts': 'fee\n' })
  await untilLanded()
  await put(fee.directory, { 'way/kept.log': 'nobody was told\n' })
  await put(root, { 'way/a.md': null })
  await rm(`${root}/way`, { recursive: true })
  await put(root, { way: 'a file now\n' })
  await put(fee.directory, { 'src/fee.ts': 'fee, again\n' })
  await lines.finish('fee', 'last')
  for (let steps = 0; steps < 3; steps += 1) await here.landings().step(at.instance)
  expect((await filesOf(fee.directory))['way/kept.log']).toBe('nobody was told\n')
})
