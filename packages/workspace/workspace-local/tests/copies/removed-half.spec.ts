import { existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Toward } from '@omne-harness/workspace-contract'
import { smallShop, withLine, type SmallShop } from './small-shop.ts'
import { ALICE, filesOf, line, op, put, TERMS, type Files } from './world.ts'

const [FIRST, NEW, GONE, CART] = [
  'src/price.ts',
  'src/fee/price.ts',
  'src/gone.ts',
  'src/cart.ts',
] as const
const OTHER = 'src/PRICE.ts'
const CART_WAS = withLine(2, '2')
const never = new AbortController().signal
const isOneFileInAnyCase = existsSync(tmpdir().toUpperCase())

const REFUSED = async () => ({ kind: 'refused', reason: 'no-access' }) as const
const ASLEEP = async () => ({ kind: 'unavailable', diagnostic: 'asleep' }) as const
const WAYS = { 'cannot be written': REFUSED, 'is away too long': ASLEEP } as const
type Way = keyof typeof WAYS

type Act = (shop: SmallShop) => Promise<unknown>
const removes =
  (path: string): Act =>
  ({ fee }) =>
    rm(join(fee.directory, path))
const does =
  (files: Files): Act =>
  ({ fee }) =>
    put(fee.directory, files)
const aPerson =
  (files: Files): Act =>
  ({ root }) =>
    put(root, files)
const lands: Act = async ({ lines, at, here }) => {
  for (let times = 0; times < 4; times += 1) {
    await lines.land('fee', at)
    here.clock.now += 1
  }
}
const goesOn: Act = async shop => {
  await does({ [CART]: withLine(2, 'fee') })(shop)
  await lands(shop)
}
const takesIn: Act = async ({ here, fee }) => {
  const answer = await here.service.takeIn(ALICE, line('fee'), fee.copy, never)
  expect(answer).not.toHaveProperty('diagnostic')
}
let moves = 0
const moved =
  (toward: Toward): Act =>
  async ({ here, lines, at, landings }) => {
    const { landing } = (await landings()).find(({ undoes }) => undoes === null)!
    const asked = { operation: op(`move-${(moves += 1)}`), landing, toward, by: null }
    expect(await here.service.landed.move(ALICE, asked)).toMatchObject({ kind: 'accepted' })
    await lines.work(at)
  }
const [out, inAgain] = [moved('out'), moved('in')]

const WORK = {
  'gives it another name': async ({ fee }: SmallShop) => {
    await mkdir(join(fee.directory, 'src/fee'), { recursive: true })
    await rename(join(fee.directory, FIRST), join(fee.directory, NEW))
  },
  'writes it anew at another name': async (shop: SmallShop) => {
    await does({ [NEW]: 'all\nof\nit\nanew\n' })(shop)
    await removes(FIRST)(shop)
  },
  'gives it its other spelling': async ({ fee }: SmallShop) =>
    rename(join(fee.directory, FIRST), join(fee.directory, OTHER)),
} satisfies Record<string, Act>
type Work = keyof typeof WORK

/** All that is new comes, and where it stops there, what is to be removed is there still. */
async function after(
  work: Act,
  stopsAs: Way | null,
  acts: readonly Act[],
  barred: readonly string[] = [FIRST],
) {
  const shop = await smallShop()
  const { here, lines, root, at, fee } = shop
  try {
    await work(shop)
    if (stopsAs !== null)
      here.disk.hooks.before = async ({ file, path }) =>
        file.startsWith(root) && barred.includes(path) ? WAYS[stopsAs]() : undefined
    await lines.finish('fee', 'one')
    const landings = here.landings()
    for (let times = 0; times < 10 && (await shop.landings()).length === 0; times += 1) {
      await lines.work(at, landings)
      here.clock.now += TERMS.awayMs
    }
    delete here.disk.hooks.before
    expect((await shop.landings())[0]).toMatchObject({ isPartly: stopsAs !== null })
    for (const act of acts) await act(shop)
    return { source: await filesOf(root), copy: await filesOf(fee.directory) }
  } finally {
    await here.clear()
  }
}

const kept = { [FIRST]: 'price\n', [GONE]: 'gone\n', [CART]: withLine(2, 'fee') }
const atNew = aPerson({ [NEW]: 'mine\n' })
const STAYS: readonly (readonly [string, readonly Act[], Files])[] = [
  ['nothing', [out], kept],
  ['a person changes it', [out, aPerson({ [FIRST]: 'dear\n' })], { ...kept, [FIRST]: 'dear\n' }],
  ['a person writes at the new name', [out, atNew], { ...kept, [NEW]: 'mine\n' }],
  ['it was in again for a while', [out, inAgain, out], kept],
  ['it landed, was in again and out again', [out, goesOn, inAgain, out], kept],
]
const GOES: readonly (readonly [string, readonly Act[]])[] = [
  ['its landing goes on', []],
  ['its landing is in again', [out, inAgain]],
  ['its landing is in again after others', [out, goesOn, inAgain, takesIn]],
  ['a person removes it', [out, ({ root }) => rm(join(root, FIRST))]],
  [
    'its agent removes it once more',
    [
      out,
      aPerson({ [NEW]: 'mine\n', [CART]: withLine(2, 'a person') }),
      does({ [CART]: withLine(2, 'fee') }),
      ({ lines, at }) => lines.land('fee', at),
      removes(FIRST),
      aPerson({ [NEW]: 'mine\nand more\n' }),
    ],
  ],
]

const everyWay = (work: Work, acts: readonly Act[]) =>
  Promise.all(
    ([null, 'cannot be written', 'is away too long'] as const).map(way =>
      after(WORK[work], way, [...acts, goesOn]),
    ),
  )

// Where the disk takes both spellings for one file, none is left to remove once the other is there.
const isOfThisDisk = (work: Work) => !isOneFileInAnyCase || work !== 'gives it its other spelling'
describe.each(Object.keys(WORK) as Work[])(
  'a landing that stops before it removes a file, of a copy that %s,',
  work => {
    it.runIf(isOfThisDisk(work)).each(STAYS)(
      'leaves it once it is taken out, and %s',
      async (_name, acts, files) => {
        const [whole, ...halves] = await everyWay(work, acts)
        expect(halves).toEqual([whole, whole])
        expect(whole!.source).toMatchObject(files)
      },
    )

    it.runIf(isOfThisDisk(work)).each(GOES)('removes it where %s', async (_name, acts) => {
      const [whole, ...halves] = await everyWay(work, acts)
      expect(halves).toEqual([whole, whole])
      expect(whole!.source).not.toHaveProperty([FIRST])
    })
  },
)

it('leaves it although it is in again, where a person wrote there since', async () => {
  const acts = [out, aPerson({ [FIRST]: 'dear\n' }), goesOn, inAgain, takesIn, goesOn]
  const { source, copy } = await after(WORK['gives it another name'], 'cannot be written', acts)
  expect(source).toMatchObject({ [FIRST]: 'dear\n' })
  expect(copy).toEqual(source)
})

it('removes it where its agent did so again, when it was there to be looked at', async () => {
  const acts: Act[] = [
    aPerson({ [FIRST]: 'dear\n' }),
    ({ lines, at }) => lines.land('fee', at),
    async ({ fee }) => expect(await filesOf(fee.directory)).toMatchObject({ [FIRST]: 'dear\n' }),
    removes(FIRST),
    out,
    goesOn,
    takesIn,
  ]
  const { source, copy } = await after(WORK['gives it another name'], 'cannot be written', acts)
  expect(source).not.toHaveProperty([FIRST])
  expect(copy).toEqual(source)
})

it('leaves it although it could not be put into the copy again at first', async () => {
  let isBarred = true
  const acts: Act[] = [
    out,
    async ({ here, fee }) => {
      here.disk.hooks.before = async ({ file, path }) =>
        isBarred && file.startsWith(fee.directory) && path === FIRST ? REFUSED() : undefined
    },
    goesOn,
    async () => {
      isBarred = false
    },
    goesOn,
  ]
  const { source, copy } = await after(WORK['gives it another name'], 'cannot be written', acts)
  expect(source).toMatchObject(kept)
  expect(copy).toEqual(source)
})

it('leaves every file it had not removed, and says to its line who brought them back', async () => {
  const work: Act = async shop => {
    await does({ 'src/a.ts': 'a\n' })(shop)
    await removes(GONE)(shop)
    await removes(FIRST)(shop)
  }
  const told: unknown[] = []
  const reads: Act = async ({ here, fee }) => {
    const asked = { instance: fee.copy, after: 0, limit: 30, atMs: here.clock.now }
    const read = await here.store.changes(asked)
    if (read.kind !== 'read') throw new Error(read.kind)
    for (const { by, files } of read.value.changes)
      told.push([by.reference, files.map(({ kind, path }) => [kind, path])])
  }
  const acts = [out, goesOn, reads]
  const { source, copy } = await after(work, 'cannot be written', acts, [FIRST, GONE])
  expect(source).toEqual(kept)
  expect(copy).toEqual(kept)
  expect(told).toEqual([
    [
      'person',
      [
        ['removed', 'src/a.ts'],
        ['written', GONE],
        ['written', FIRST],
      ],
    ],
  ])
})

// Where the two spellings are two files, a stop at the new one is a stop before anything has landed.
it.runIf(isOneFileInAnyCase)(
  'is taken out as a whole where a file has its other spelling and not yet what is new in it',
  async () => {
    const work: Act = async ({ fee }) => {
      await rename(join(fee.directory, FIRST), join(fee.directory, OTHER))
      await put(fee.directory, { [OTHER]: 'price\nand fee\n', 'src/a.ts': 'a\n' })
    }
    const was = { [FIRST]: 'price\n', [GONE]: 'gone\n', [CART]: CART_WAS }
    const { source: once } = await after(work, 'cannot be written', [out], [OTHER])
    expect(once).toEqual(was)
    const { source, copy } = await after(work, 'cannot be written', [out, lands], [OTHER])
    expect(source).toEqual({ ...was, [FIRST]: 'price\nand fee\n', 'src/a.ts': 'a\n' })
    expect(copy).toEqual(source)
  },
)

it('still gets its other spelling, and is there once, where the landing taken out stopped before it', async () => {
  const work: Act = async shop => {
    await rename(join(shop.fee.directory, FIRST), join(shop.fee.directory, OTHER))
    await does({ 'lib/a.ts': 'a\n' })(shop)
  }
  const { source, copy } = await after(work, 'cannot be written', [out, lands], [FIRST, OTHER])
  expect(source).toEqual({ [OTHER]: 'price\n', [GONE]: 'gone\n', [CART]: CART_WAS })
  expect(copy).toEqual(source)
})
