import { describe, expect, it } from 'vitest'
import { ahead, isDone, letsWrite, type PlaceChange } from '../src/model/attached-here.ts'
import { fitting } from '../src/model/chip-fold.ts'
import { effectOf, placeActions, standingIn, standingNew } from '../src/model/place-actions.ts'
import { leftOver } from '../src/model/place-change.ts'
import { keptHere, startOf, withPlace } from '../src/model/place-memory.ts'
import { attachedHere, placed } from './fixtures/attached-world.ts'

const picked = (name: string) =>
  ({ kind: 'workspace', workspace: `wsp_${name}`, instance: `wsi_${name}` }) as const
const shop = placed('shop')
const docs = placed('docs')
const api = placed('api', { readonly: true })
const three = attachedHere([shop, docs, api])

const CHANGES = {
  'attach another': { kind: 'attach', resource: picked('admin') },
  'attach what is there': { kind: 'attach', resource: picked('docs') },
  'attach what is there to read': { kind: 'attach', resource: picked('api') },
  'replace by another': { kind: 'replace', resource: picked('admin') },
  'replace by what is there': { kind: 'replace', resource: picked('docs') },
  'replace by the main one': { kind: 'replace', resource: picked('shop') },
  detach: { kind: 'detach', place: docs },
  'detach the main one': { kind: 'detach', place: shop },
  'make main': { kind: 'make-main', place: api },
  'only to read': { kind: 'set-read-only', place: docs, readonly: true },
  'to write': { kind: 'set-read-only', place: api, readonly: false },
} as const satisfies Record<string, PlaceChange>
type Named = keyof typeof CHANGES

describe('what each change comes to', () => {
  it.each<[Named, string, boolean, boolean]>([
    ['attach another', 'shop docs api(读) +admin', true, false],
    ['attach what is there', 'shop docs api(读)', true, true],
    ['attach what is there to read', 'shop docs api(读)', true, false],
    ['replace by another', '+admin docs api(读)', true, false],
    ['replace by what is there', '+docs shop api(读)', true, false],
    ['replace by the main one', '+shop docs api(读)', true, true],
    ['detach', 'shop api(读)', true, false],
    ['detach the main one', 'docs api(读)', true, false],
    ['make main', '+api(读) shop docs', false, false],
    ['only to read', 'shop +docs(读) api(读)', false, false],
    ['to write', 'shop docs +api', true, false],
  ])('%s: the line shows it at once', (name, line, lets, already) => {
    const change = CHANGES[name]
    const shown = ahead(
      three,
      change,
      'resource' in change ? change.resource.workspace.slice(4) : '',
    )
    expect(
      shown
        .map(
          ({ name: each, readonly, coming }) =>
            `${coming === true ? '+' : ''}${each}${readonly ? '(读)' : ''}`,
        )
        .join(' '),
    ).toBe(line)
    expect([letsWrite(change), isDone(three, change)]).toEqual([lets, already])
  })

  it('each is known as done once what is attached is what it asked for', () => {
    const after: Partial<Record<Named, ReturnType<typeof attachedHere>>> = {
      'attach another': attachedHere([shop, docs, api, placed('admin')]),
      'attach what is there to read': attachedHere([shop, docs, placed('api')]),
      'replace by another': attachedHere([placed('admin'), docs, api]),
      'replace by what is there': attachedHere([docs, shop, api]),
      detach: attachedHere([shop, api]),
      'detach the main one': attachedHere([docs, api]),
      'make main': attachedHere([api, shop, docs]),
      'only to read': attachedHere([shop, placed('docs', { readonly: true }), api]),
      'to write': attachedHere([shop, docs, placed('api')]),
    }
    for (const [name, here] of Object.entries(after))
      expect([name, isDone(here, CHANGES[name as Named])]).toEqual([name, true])
  })

  it('a directory of a workspace is not that workspace', () => {
    const at = { workspace: 'wsp_docs', instance: 'wsi_docs', subdirectory: 'guide' }
    const here = attachedHere([shop, { ...docs, at }])
    expect(isDone(here, CHANGES['attach what is there'])).toBe(false)
    expect(standingIn(null, here).at(picked('docs'))).toBeNull()
  })
})

describe('what can be done on each workspace', () => {
  const can = (here: Parameters<typeof placeActions>[0], at: number) =>
    placeActions(here, here.places[at]!).map(({ label, why }) => [label, why])

  it('the main one is not made main again, only the main one is replaced, and what is only read can be let be written', () => {
    expect(can(attachedHere([shop]), 0)).toEqual([
      ['换成别的…', null],
      ['设为主工作区', '它已经是主工作区'],
      ['只当参考，不许改', null],
      ['拿掉', null],
    ])
    expect(can(three, 2)).toEqual([
      ['换成别的…', '换的是主工作区，这一个先拿掉再挂别的'],
      ['设为主工作区', null],
      ['改成能写', null],
      ['拿掉', null],
      ['打开这份 DRB', null],
    ])
  })

  it('what another DRB brought is changed only there', () => {
    const why = '它是「写论文」带来的，要去那一份里改'
    const brought = placed('notes', { brought: { drb: 'drb_1', title: '写论文' } })
    expect(can(attachedHere([shop, brought]), 1)).toEqual([
      ['换成别的…', '换的是主工作区，这一个先拿掉再挂别的'],
      ['设为主工作区', why],
      ['只当参考，不许改', why],
      ['拿掉', why],
      ['打开这份 DRB', null],
    ])
    expect(can(attachedHere([brought]), 0)[0]).toEqual(['换成别的…', why])
  })
})

describe('what a pick does', () => {
  const none = { kind: 'none', at: null } as const
  it.each([
    ['nothing attached', 0, { kind: 'workspace', at: null }, '挂上它', '挂上它'],
    ['one attached', 1, { kind: 'workspace', at: null }, '换成它', '再挂上它'],
    ['several', 3, { kind: 'workspace', at: null }, '换下主工作区，别的留着', '再挂上它'],
    ['a directory', 1, { kind: 'directory', at: null }, '换成它', '再挂上它'],
    ['one that is there', 3, { kind: 'workspace', at: 'beside' }, '设为主，一个都不拿掉', null],
    ['the main one', 3, { kind: 'workspace', at: 'main' }, null, null],
    ['a DRB', 3, { kind: 'drb', at: null }, '整份换成它，挂着的都不留', '再挂上它'],
    ['without one', 3, none, '挂着的都不留，不限目录', '挂着的都不留，不限目录'],
    ['without one, all taken away', 0, none, '不限目录', '不限目录'],
  ] as const)('%s', (_name, count, row, replace, attach) => {
    expect([effectOf('replace', row, count), effectOf('attach', row, count)]).toEqual([
      replace,
      attach,
    ])
  })

  it('new sessions start only from what is picked, or from it as well', () => {
    const last = keptHere(three)!
    const { at, effect, hasOther } = standingNew(last, true)
    expect([at(picked('shop')), at(picked('api')), at(picked('admin')), at(null)]).toEqual([
      'main',
      'beside',
      null,
      null,
    ])
    const row = (where: 'main' | 'beside' | null) => ({ kind: 'workspace', at: where }) as const
    expect([effect('replace', row('main')), effect('attach', row(null)), hasOther]).toEqual([
      '新会话只从它开始',
      '再带上它',
      true,
    ])
    expect(effect('attach', row('beside'))).toBeNull()
    expect(standingNew(null, true)).toMatchObject({ hasOther: false })
    expect(standingNew(last, false).hasOther).toBe(false)
  })
})

describe('what new sessions start with', () => {
  it('is all that was attached last, the main one first and with what is only read; a DRB with a name is one', () => {
    const kept = keptHere(three)!
    expect(startOf(kept)).toEqual({
      places: [
        { workspace: 'wsp_shop', instance: 'wsi_shop', name: 'shop' },
        { workspace: 'wsp_docs', instance: 'wsi_docs', name: 'docs' },
        { workspace: 'wsp_api', instance: 'wsi_api', name: 'api', readonly: true },
      ],
    })
    const drb = { drb: 'drb_1', title: '写论文', named: true }
    expect(startOf(keptHere({ ...three, drb })!)).toEqual({
      resource: { kind: 'drb', drb: 'drb_1' },
      resourceName: '写论文',
    })
    expect(startOf(keptHere(attachedHere([shop]))!)).toEqual({
      resource: picked('shop'),
      resourceName: 'shop',
    })
    expect(startOf(keptHere(attachedHere([api]))!)).toHaveProperty('places')
    expect(keptHere(attachedHere([]))).toBeNull()
  })

  it('what a DRB inside brought is kept as that DRB, once', () => {
    const brought = { drb: 'drb_1', title: '写论文' }
    const here = attachedHere([shop, placed('a', { brought }), placed('b', { brought })])
    expect(startOf(keptHere(here)!)).toEqual({
      places: [
        { workspace: 'wsp_shop', instance: 'wsi_shop', name: 'shop' },
        { drb: 'drb_1', name: '写论文' },
      ],
    })
  })

  it('one more goes beside those there, and one that is there already does not come twice', () => {
    const shopAlone = keptHere(attachedHere([shop]))!
    const both = withPlace(shopAlone, keptHere(attachedHere([docs]))!)
    expect(both).toMatchObject({ workspaces: [{ name: 'shop' }, { name: 'docs' }] })
    expect(withPlace(both, shopAlone)).toEqual(both)
    expect(withPlace({ kind: 'none' }, shopAlone)).toEqual(shopAlone)
  })
})

describe('the chips there is room for', () => {
  const room = { gap: 2, end: 20, more: 40 }
  it.each([
    [[50, 50], 200, 2],
    [[50, 50], 124, 2],
    [[50, 50], 123, 1],
    [[50, 50, 50, 50], 170, 2],
    [[500, 50], 100, 1],
    [[], 100, 0],
  ])('of %j in %i stand %i', (widths, width, count) => {
    expect(fitting(widths, { ...room, room: width })).toBe(count)
  })
})

it('what is left over after a change is said: what is not finished, and what still keeps a place from being written, in its own words', () => {
  const still = (rest: object) => ({
    place: 'docs',
    marked: 'docs',
    why: null,
    instead: null,
    ...rest,
  })
  expect(leftOver('docs', { unfinished: [], still: [] })).toBeNull()
  expect(
    leftOver('shop 的副本', { unfinished: ['还有 3 个文件没合，收口时照样合'], still: [] }),
  ).toBe('「shop 的副本」还有 3 个文件没合，收口时照样合')
  expect(leftOver('docs', { unfinished: [], still: [still({})] })).toBe(
    '「docs」还是不许改：它还标着只读',
  )
  expect(
    leftOver('docs', {
      unfinished: [],
      still: [still({ marked: '文档' }), still({ why: '这是源', instead: '去副本里改' })],
    }),
  ).toBe('「docs」还是不许改：「文档」还标着只读；「docs」还是不许改：这是源。去副本里改')
})
