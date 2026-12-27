import type { StockedConvention } from '@omne-harness/workspace-contract'
import { describe, expect, it } from 'vitest'
import {
  ALICE,
  HERE,
  LOCAL,
  SHARED,
  STOCKED,
  STRANGER,
  vault,
  VAULT,
  world,
} from './conventions-world.ts'

const NOTES = { 'docs/.obsidian/app.json': '{}', 'docs/a.md': '# a', 'src/cart.ts': 'x' }
const said = (conventions: object) => JSON.stringify({ conventions })
const one = { kind: 'one', interpretation: vault } as const
const ONCE = { path: 'docs', convention: VAULT, interpretation: vault }
const FROM = { plugin: 'obsidian-vault', version: 'sha256:1' }

type World = ReturnType<typeof world>
async function here({ conventions }: World, ...lookedAt: string[]) {
  const read = await conventions.read(ALICE, HERE, lookedAt)
  if (read.kind !== 'read') throw new Error(read.kind)
  return read
}
const directories = async (of: World) => {
  const { declared } = await here(of)
  return declared.kind === 'read' ? declared.directories : declared
}

describe('what is declared', () => {
  const declared = { ...NOTES, [SHARED]: said({ docs: VAULT, gone: VAULT }) }

  it('stands by what is there now for whoever asks, whichever came first', async () => {
    const shop = world(declared)
    expect(await directories(shop)).toEqual([
      {
        path: 'docs',
        isThere: true,
        writtenIn: 'shared',
        standing: { kind: 'not-installed', convention: VAULT, isThere: true },
        stocked: null,
      },
      {
        path: 'gone',
        isThere: false,
        writtenIn: 'shared',
        standing: { kind: 'not-installed', convention: VAULT, isThere: false },
        stocked: null,
      },
    ])
    shop.place(VAULT, one)
    const inEffect = { kind: 'in-effect', convention: VAULT, interpretation: vault }
    expect(await directories(shop)).toMatchObject([
      { standing: { ...inEffect, isThere: true } },
      { standing: { ...inEffect, isThere: false } },
    ])
    shop.place(VAULT, { kind: 'conflict', by: ['a', 'b'] })
    expect(await directories(shop)).toMatchObject([
      { standing: { kind: 'conflict', convention: VAULT, by: ['a', 'b'] } },
      { standing: { kind: 'conflict' } },
    ])
    shop.takeAway(VAULT)
    expect(await directories(shop)).toMatchObject([
      { standing: { kind: 'not-installed' } },
      { standing: { kind: 'not-installed' } },
    ])
    shop.unreadPoint()
    expect(await directories(shop)).toMatchObject([
      { standing: { kind: 'uninterpreted', reason: 'undeclared' } },
      { standing: { kind: 'uninterpreted' } },
    ])
  })

  it('names the plugin that would interpret it, while nothing here does', async () => {
    const shop = world(declared)
    const drive = { ...STOCKED, plugin: 'file-drive', convention: 'file-drive' as never }
    shop.inStock([drive, STOCKED])
    expect(await directories(shop)).toMatchObject([{ stocked: STOCKED }, { stocked: STOCKED }])
    shop.place(VAULT, one)
    expect(await directories(shop)).toMatchObject([{ stocked: null }, { stocked: null }])
  })

  it('takes the local file first, and a link or a file at the path is no directory', async () => {
    const shop = world({ ...declared, [LOCAL]: said({ docs: null, 'src/cart.ts': VAULT }) })
    shop.put('gone', { refused: 'is-link' })
    expect(await directories(shop)).toMatchObject([
      { path: 'gone', standing: { isThere: false } },
      { path: 'src/cart.ts', writtenIn: 'local', standing: { isThere: false } },
    ])
  })

  it.each([
    ['no JSON', '{'],
    ['a list', '[]'],
    ['a name that is none', said({ docs: 'Obsidian' })],
  ])('is not read at all from %s, and nothing is proposed over it', async (_name, bad) => {
    const shop = world({ ...declared, [LOCAL]: bad })
    shop.place(VAULT, one)
    expect(await here(shop, 'docs')).toEqual({
      kind: 'read',
      declared: { kind: 'unreadable', file: LOCAL, reason: expect.any(String) },
      proposed: [],
    })
  })

  it('is not read from what is no text', async () => {
    const shop = world(NOTES)
    shop.inStock([STOCKED])
    shop.put(SHARED, new Uint8Array([0xff]))
    expect(await here(shop, 'docs')).toEqual({
      kind: 'read',
      declared: { kind: 'unreadable', file: SHARED, reason: 'it is not UTF-8' },
      proposed: [],
    })
  })

  it('is not read from a link, and is told to nobody who may not be here', async () => {
    const shop = world(NOTES)
    shop.put(SHARED, { refused: 'is-link' })
    expect(await directories(shop)).toEqual({
      kind: 'file-refused',
      file: SHARED,
      refused: 'is-link',
    })
    expect(await shop.conventions.read(STRANGER, HERE, [])).toEqual({ kind: 'not-permitted' })
  })
})

describe('what a directory looks like', () => {
  it('is offered from what is installed, and from a plugin that is not, and nothing is written', async () => {
    const shop = world(NOTES)
    expect((await here(shop, 'docs')).proposed).toEqual([])
    shop.inStock([STOCKED])
    expect((await here(shop, 'docs')).proposed).toEqual([{ ...ONCE, from: FROM }])
    shop.place(VAULT, one)
    expect((await here(shop, 'docs')).proposed).toEqual([{ ...ONCE, from: null }])
    expect(shop.made).toEqual([])
    expect(shop.installs).toEqual([])
  })

  it('goes by what is directly in the directories looked at, the root included, and in no other', async () => {
    const shop = world(NOTES)
    shop.inStock([STOCKED])
    expect((await here(shop, '.', 'src', '../docs', 'docs/')).proposed).toEqual([])
    shop.put('.obsidian/app.json', '{}')
    expect((await here(shop, '.', 'src')).proposed).toMatchObject([{ path: '.' }])
    expect((await here(shop, '.', '.', 'docs')).proposed).toHaveLength(2)
  })

  it('offers every one it looks like', async () => {
    const shop = world({ ...NOTES, 'docs/files.drive': '' })
    const drive = { title: '网盘', says: '', signs: ['x', 'files.drive'] }
    shop.inStock([
      STOCKED,
      {
        ...STOCKED,
        plugin: 'file-drive',
        convention: 'file-drive' as never,
        interpretation: drive,
      },
    ])
    expect((await here(shop, 'docs')).proposed.map(({ convention }) => convention)).toEqual([
      'obsidian-vault',
      'file-drive',
    ])
  })

  it.each([
    ['the directory is declared', { docs: 'code' }, []],
    ['it follows that already, from over it', { '.': VAULT }, []],
    ['something else is declared over it', { '.': 'code' }, [ONCE]],
  ])('when %s', async (_name, conventions, proposed) => {
    const shop = world({ ...NOTES, [SHARED]: said(conventions) })
    shop.place(VAULT, one)
    expect((await here(shop, 'docs')).proposed).toMatchObject(proposed)
  })

  it.each([
    ['absent', 1],
    ['held', 1],
    ['disabled', 0],
    ['other', 0],
  ] as const)('a plugin that is %s for the tenant offers %i', async (standing, count) => {
    const shop = world(NOTES)
    shop.inStock([{ ...STOCKED, standing }])
    expect((await here(shop, 'docs')).proposed).toHaveLength(count)
  })

  it('is not said while the point cannot be read, nor of a directory that cannot be looked into', async () => {
    const shop = world(NOTES)
    shop.place(VAULT, one)
    shop.looking(() => {
      throw new Error('down')
    })
    expect((await here(shop, 'docs')).proposed).toEqual([])
    shop.looking(null)
    shop.unreadPoint()
    expect((await here(shop, 'docs')).proposed).toEqual([])
  })

  it('of a convention without signs is nothing', async () => {
    const shop = world(NOTES)
    shop.place(VAULT, { kind: 'one', interpretation: { title: '库', says: '' } })
    expect((await here(shop, 'docs', '.')).proposed).toEqual([])
  })

  it('goes on by what is installed while the stock does not answer', async () => {
    const shop = world({ ...NOTES, [SHARED]: said({ src: VAULT }) })
    shop.place(VAULT, one)
    shop.inStock(() => {
      throw new Error('down')
    })
    expect((await here(shop, 'docs')).proposed).toHaveLength(1)
  })

  it('goes on by what is installed while the stock cannot be read', async () => {
    const shop = world(NOTES)
    shop.place(VAULT, one)
    shop.inStock({ kind: 'unreadable', reason: 'none' })
    expect((await here(shop, 'docs')).proposed).toHaveLength(1)
  })

  it('takes no sign that would lead out of the directory, or further in', async () => {
    const signs = ['../src', 'a/b', '', '.', '..']
    const shop = world({
      ...NOTES,
      ...Object.fromEntries(signs.map(sign => [`docs/${sign}`, 'there'])),
    })
    const odd: StockedConvention = { ...STOCKED, interpretation: { ...vault, signs } }
    shop.inStock([odd])
    expect((await here(shop, 'docs')).proposed).toEqual([])
  })
})

describe('when there is very much of it', () => {
  it('looks at so many of the declared directories, tells how many there are, and asks for few at once', async () => {
    const all = Array.from({ length: 5_000 }, (_, at) => [`d${String(at).padStart(4, '0')}`, VAULT])
    const shop = world({ [SHARED]: said(Object.fromEntries(all)) })
    const { declared } = await here(shop)
    if (declared.kind !== 'read') throw new Error(declared.kind)
    expect(declared.total).toBe(5_000)
    expect(declared.directories).toHaveLength(1_000)
    expect(shop.looks()).toMatchObject({ all: 1_000, most: 32 })
  })

  it('leaves out none of the directories looked at', async () => {
    const many = Array.from({ length: 300 }, (_, at) => `v${String(at)}`)
    const shop = world(Object.fromEntries(many.map(path => [`${path}/.obsidian/app.json`, '{}'])))
    shop.place(VAULT, one)
    expect((await here(shop, ...many)).proposed).toHaveLength(300)
    expect(shop.looks().most).toBeLessThanOrEqual(32)
  })
})
