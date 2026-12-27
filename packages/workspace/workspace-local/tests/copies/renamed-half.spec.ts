import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, filesOf, line, op, put, TERMS, type Files } from './world.ts'

const [FIRST, NEW] = ['src/price.ts', 'src/fee/price.ts'] as const
const never = new AbortController().signal

const REFUSED = async () => ({ kind: 'refused', reason: 'no-access' }) as const
const ASLEEP = async () => ({ kind: 'unavailable', diagnostic: 'asleep' }) as const
const WAYS = { 'cannot be written': REFUSED, 'is away too long': ASLEEP } as const
type Way = keyof typeof WAYS

type Between = (shop: SmallShop) => Promise<unknown>
const takesIn: Between = ({ here, fee }) => here.service.takeIn(ALICE, line('fee'), fee.copy, never)
const writes =
  (files: Files): Between =>
  ({ root }) =>
    put(root, files)

async function land(shop: SmallShop): Promise<void> {
  for (let times = 0; times < 4; times += 1) {
    await shop.lines.land('fee', shop.at)
    shop.here.clock.now += 1
  }
}

/** The new name comes, and where it stops there, the first one stays: taken out again, and then whatever is done between. */
async function after(stopsAs: Way | null, between: readonly Between[]) {
  const shop = await smallShop()
  const { here, lines, root, at, fee } = shop
  try {
    await mkdir(join(fee.directory, 'src/fee'), { recursive: true })
    await rename(join(fee.directory, FIRST), join(fee.directory, NEW))
    if (stopsAs !== null)
      here.disk.hooks.before = async ({ file, path }) =>
        file.startsWith(root) && path === FIRST ? WAYS[stopsAs]() : undefined
    await lines.finish('fee', 'one')
    const landings = here.landings()
    while ((await shop.landings()).length === 0) {
      await lines.work(at, landings)
      here.clock.now += TERMS.awayMs
    }
    delete here.disk.hooks.before
    const [landed] = await shop.landings()
    expect(landed).toMatchObject({ isPartly: stopsAs !== null })
    const out = { operation: op('out'), landing: landed!.landing, toward: 'out', by: null } as const
    await here.service.landed.move(ALICE, out)
    await lines.work(at)
    expect(await filesOf(root)).toMatchObject({ [FIRST]: 'price\n' })
    for (const each of between) await each(shop)
    await put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') })
    await land(shop)
    return { source: await filesOf(root), copy: await filesOf(fee.directory) }
  } finally {
    await here.clear()
  }
}

const kept = { [FIRST]: 'price\n', 'src/cart.ts': withLine(2, 'fee') }
const CASES: readonly (readonly [string, readonly Between[], Files])[] = [
  ['nothing', [], kept],
  ['it is taken in', [takesIn], kept],
  ['a person changes it', [writes({ [FIRST]: 'dear\n' })], { ...kept, [FIRST]: 'dear\n' }],
  ['a person writes at the new name', [writes({ [NEW]: 'mine\n' })], { ...kept, [NEW]: 'mine\n' }],
  [
    'a person writes at the new name and it is taken in',
    [writes({ [NEW]: 'mine\n' }), takesIn],
    { ...kept, [NEW]: 'mine\n' },
  ],
]

const everyWay = (between: readonly Between[]) =>
  Promise.all(
    ([null, 'cannot be written', 'is away too long'] as const).map(way => after(way, between)),
  )

describe('a file that only got another name, where that stops halfway and is taken out again', () => {
  it.each(CASES)('ends as if it had landed whole: %s', async (_name, between, files) => {
    const [whole, ...halves] = await everyWay(between)
    expect(halves).toEqual([whole, whole])
    expect(whole!.source).toMatchObject(files)
  })

  it.each([
    ['a person', [({ root }) => rm(join(root, FIRST))]],
    [
      'its agent, once it is there again',
      [
        writes({ [NEW]: 'mine\n', 'src/cart.ts': withLine(2, 'a person') }),
        ({ fee }) => put(fee.directory, { 'src/cart.ts': withLine(2, 'fee') }),
        ({ lines, at }) => lines.land('fee', at),
        ({ fee }) => rm(join(fee.directory, FIRST)),
        writes({ [NEW]: 'mine\nand more\n' }),
      ],
    ],
  ] satisfies readonly (readonly [string, readonly Between[]])[])(
    'does not come back once it was taken away by %s',
    async (_who, between) => {
      const [whole, ...halves] = await everyWay(between)
      expect(halves).toEqual([whole, whole])
      expect(whole!.source).not.toHaveProperty([FIRST])
    },
  )
})
