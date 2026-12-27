import { appendFile, readdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { InstanceAt, LandingId, Toward } from '@omne-harness/workspace-contract'
import { dyingAt } from './lines.ts'
import { smallShop, type SmallShop } from './small-shop.ts'
import { ALICE, filesOf, op, put, type World } from './world.ts'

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

const named = (name: string) => ({ 'src/price.ts': null, [name]: 'price\nand fee\n' })
async function landed(): Promise<LandingId> {
  const finished = await lines.land('fee', at)
  if (finished.kind !== 'ended' || finished.end.kind !== 'landed')
    throw new Error(JSON.stringify(finished))
  return finished.end.landing
}
let asked = 0
const ask = (landing: LandingId, toward: Toward) =>
  here.service.landed.move(ALICE, {
    operation: op(`renamed-${(asked += 1)}`),
    landing,
    toward,
    by: null,
  })
/** Whatever its name is, also one that is only there while a file is exchanged. */
async function isAnywhere(directory: string, text: string): Promise<boolean> {
  const all = await readdir(directory, { recursive: true, withFileTypes: true })
  const files = all.filter(each => each.isFile()).map(each => join(each.parentPath, each.name))
  return (await Promise.all(files.map(file => readFile(file, 'utf8')))).some(each =>
    each.includes(text),
  )
}

describe.each(['a/price.ts', 'z/price.ts', 'src/PRICE.ts'])(
  'a file of a person that gets the name %s',
  name => {
    it('is in the source at every instant, wherever its landing or its undoing stops', async () => {
      let stops = 0
      for (const toward of ['land', 'out', 'in'] as const) {
        for (let nth = 1; ; nth += 1) {
          await put(fee.directory, named(name))
          const before = await filesOf(root)
          const ready = toward === 'land' ? null : await landed()
          const after = await filesOf(root)
          if (toward === 'in') {
            await ask(ready!, 'out')
            await lines.work(at)
          }
          if (ready === null) await lines.finish('fee', 'one')
          else await ask(ready, toward === 'land' ? 'out' : toward)
          const dying = dyingAt(here, nth, true)
          await lines.work(at, dying.landings)
          expect([toward, nth, await isAnywhere(root, 'price')]).toEqual([toward, nth, true])
          await lines.work(at)
          const whole = { ...before, 'src/price.ts': undefined, [name]: 'price\nand fee\n' }
          expect(await filesOf(root)).toEqual(
            JSON.parse(JSON.stringify(toward === 'out' ? before : ready === null ? whole : after)),
          )
          await here.clear()
          shop = await smallShop()
          ;({ here, lines, root, at, fee } = shop)
          if (!dying.isDead()) break
          stops += 1
        }
      }
      expect(stops).toBeGreaterThan(12)
    }, 240_000)

    it('is in one place or the other when the source goes away in the middle of its undoing', async () => {
      await put(fee.directory, named(name))
      const landing = await landed()
      await ask(landing, 'out')
      here.disk.hooks.after = async () => {
        delete here.disk.hooks.after
        await rename(root, `${root}-away`)
      }
      await lines.work(at)
      await rename(`${root}-away`, root)
      expect(await isAnywhere(root, 'price')).toBe(true)
    })
  },
)

it('a file keeps its first name until what a person wrote at the new one is in the copy too', async () => {
  await put(fee.directory, named('z/price.ts'))
  await lines.finish('fee', 'one')
  let isMet = false
  here.disk.hooks.before = async instant => {
    if (isMet || instant.path !== 'z/price.ts') return
    isMet = true
    await put(root, { 'z/price.ts': 'a person\n' })
    here.disk.hooks.before = async ({ path }) => {
      if (path === 'src/price.ts') expect(await filesOf(root)).toHaveProperty(['z/price.ts'])
    }
  }
  await lines.work(at)
  expect(isMet).toBe(true)
  expect(await isAnywhere(root, 'price')).toBe(true)
  expect(await filesOf(root)).toMatchObject({ 'z/price.ts': 'a person\n' })
})

it('a directory comes where a file was, and as long as it is there the file does not come back: nothing is taken away for it', async () => {
  await rm(join(fee.directory, 'src/price.ts'))
  await put(fee.directory, { 'src/price.ts/index.ts': 'price\nand fee\n' })
  const landing = await landed()
  const after = await filesOf(root)
  expect(after).toMatchObject({ 'src/price.ts/index.ts': 'price\nand fee\n' })
  await ask(landing, 'out')
  await lines.work(at)
  expect(await filesOf(root)).toEqual(after)
  const read = await here.service.landed.read(ALICE, landing)
  expect(read).toMatchObject({
    value: { landing: { standing: { kind: 'in', couldNot: { why: { kind: 'cannot-write' } } } } },
  })
})

it.each(['z/price.ts', 'src/PRICE.ts'])(
  'what a person writes at %s in the very instant it is brought in again takes nothing of the file away',
  async name => {
    await put(fee.directory, named(name))
    const landing = await landed()
    await ask(landing, 'out')
    await lines.work(at)
    let isMet = false
    here.disk.hooks.between = async instant => {
      if (isMet || instant.path !== name) return
      isMet = true
      await appendFile(instant.file, 'a person\n')
    }
    await ask(landing, 'in')
    await lines.work(at)
    expect(isMet).toBe(true)
    expect(await isAnywhere(root, 'price')).toBe(true)
    expect(await isAnywhere(root, 'a person')).toBe(true)
  },
)

/** As the environment does by itself: what a stop left beside a file is put with what was written over. */
async function clearsUp(): Promise<void> {
  const directory = join(root, 'src')
  for (const name of await readdir(directory)) {
    if (!name.startsWith('.omne-held-0-')) continue
    const [held, file] = [name, name.slice('.omne-held-0-'.length)].map(each =>
      join(directory, each),
    )
    here.disk.kept.set('left', { path: file!, bytes: await readFile(held!), atMs: here.clock.now })
    await rm(held!)
  }
}

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'a name that is only spelled otherwise is on record as taken away, though it stops at %i',
  async nth => {
    await put(fee.directory, named('src/PRICE.ts'))
    await lines.finish('fee', 'one')
    await lines.work(at, dyingAt(here, nth, true).landings)
    await clearsUp()
    await lines.work(at)
    const { copies } = await lines.finish('fee', 'one')
    expect(copies[0]?.finished).toMatchObject({ end: { kind: 'landed' } })
    const [record] = await shop.landings()
    expect(record!.files.first.toSorted()).toEqual(['src/PRICE.ts', 'src/price.ts'])
    expect(record!.putAside).toEqual([])
    const names = Object.keys(await shop.takenBack()).filter(path => /price/iu.test(path))
    expect(names).toEqual(['src/price.ts'])
  },
)
