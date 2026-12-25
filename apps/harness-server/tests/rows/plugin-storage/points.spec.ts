import { scopeOfLayer } from '@omne-harness/assets'
import {
  declare,
  empty,
  install,
  type Contract,
  type Entry,
  type Registry,
} from '@omne-harness/dynamis'
import type { GuestContext, PortCaller } from '@omne-harness/plugin-host-local'
import { describe, expect, it } from 'vitest'
import {
  DECLARATION_EXAMPLE,
  declarationForm,
  pointsPort,
} from '../../../src/rows/plugin-storage/points.ts'

const ALICE = scopeOfLayer('tenant', 'alice')

const contract = (name: string, over: Partial<Contract> = {}): Contract => ({
  name,
  title: name,
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of a source',
  keyShape: { kind: 'pattern', pattern: '^[a-z-]+$', says: 'lower-case letters and -' },
  gives: 'nothing',
  item: { kind: 'data', fields: { url: 'string' }, shape: { kind: 'json' } },
  trial: 'Put one, then read the point: it is there.',
  example: `{"point":"${name}","key":"<key>","data":{"url":"https://x"}}`,
  resolve: 'conflict',
  binding: 'run',
  onError: 'skipped',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary: 'Where skins come from.',
  ...over,
})

const source = (key: string, url: string, scope = ALICE): Entry => ({
  point: 'dream.sources',
  key,
  id: '',
  scope,
  rank: 0,
  digest: `${key}@${url}`,
  item: { url },
})

function registryOf(...by: readonly (readonly [string, readonly Entry[]])[]): Registry {
  return by.reduce((registry, [fiber, entries]) => {
    const made = install(registry, { fiber, generation: 1 }, entries)
    if (made.kind !== 'installed') throw new Error(JSON.stringify(made))
    return made.registry
  }, empty)
}

const OFFICIAL = ['notification-row', [declare(contract('notification.sources'))]] as const
const DREAM = ['plugin:dream', [declare(contract('dream.sources'), ALICE)]] as const
const MORE = ['plugin:more', [source('theme-park', 'https://a.example/park')]] as const

function reader(registry: Registry | undefined, caller: Partial<PortCaller> = {}) {
  const port = pointsPort(() => registry)({
    principal: null,
    tenant: 'alice',
    plugin: 'dream',
    ...caller,
  })
  const read = port['read']
  if (read === undefined) throw new Error('the port has no read')
  return { read }
}

describe('the port points: a plugin reads the points it declared (C26, PL-I31)', () => {
  const registry = registryOf(OFFICIAL, DREAM, MORE, [
    'plugin:pier',
    [source('pier', 'https://b.example/pier')],
  ])

  it('answers what is placed on its point now for its tenant, each with the plugin that placed it', async () => {
    expect(await reader(registry).read({ point: 'dream.sources' })).toEqual({
      outcome: 'done',
      value: {
        items: [
          { key: 'pier', id: '', data: { url: 'https://b.example/pier' }, from: 'pier' },
          { key: 'theme-park', id: '', data: { url: 'https://a.example/park' }, from: 'more' },
        ],
        conflicts: [],
        refused: [],
      },
    })
    expect(await reader(registry).read({ point: 'dream.sources', key: 'pier' })).toMatchObject({
      outcome: 'done',
      value: { items: [{ key: 'pier' }] },
    })
  })

  it('tells a key two plugins placed different items on with both of them, and what does not count with why; neither is an item', async () => {
    const both = registryOf(OFFICIAL, DREAM, MORE, [
      'plugin:pier',
      [
        source('theme-park', 'https://b.example/park'),
        { ...source('quay', 'https://b.example/quay'), item: 'no object' },
      ],
    ])
    expect(await reader(both).read({ point: 'dream.sources' })).toEqual({
      outcome: 'done',
      value: {
        items: [],
        conflicts: [{ key: 'theme-park', id: '', from: ['more', 'pier'] }],
        refused: [{ key: 'quay', id: '', from: 'pier', why: expect.stringMatching(/^breach: ./u) }],
      },
    })
  })

  it.each([
    ['a point of another name', 'notification.sources', 'dream'],
    ['a point under its name that the deployment declared', 'notification.sources', 'notification'],
  ])('refuses %s with not-yours', async (_, point, plugin) => {
    const answer = await reader(registry, { plugin }).read({ point })
    expect(answer).toEqual({
      outcome: 'refused',
      reason: `not-yours: ${point} is not a point this plugin declared; its points begin with ${plugin}.`,
    })
  })

  it('answers unavailable with the reason when its point is not declared now, as for another tenant', async () => {
    const gone = registryOf(OFFICIAL, MORE)
    const undeclared = { outcome: 'unavailable', reason: 'undeclared: dream.sources' }
    expect(await reader(gone).read({ point: 'dream.sources' })).toEqual(undeclared)
    expect(await reader(registry, { tenant: 'bob' }).read({ point: 'dream.sources' })).toEqual(
      undeclared,
    )
    expect(await reader(undefined).read({ point: 'dream.sources' })).toEqual({
      outcome: 'unavailable',
      reason: 'the registry is not there now',
    })
  })

  it.each([
    ['not an object'],
    [{ point: 3 }],
    [{ point: '' }],
    [{ point: 'dream.sources', key: 1 }],
  ])('refuses a wrong input with invalid: %j', async input => {
    const answer = await reader(registry).read(input as never)
    expect(answer).toMatchObject({
      outcome: 'refused',
      reason: expect.stringMatching(/^invalid: /u),
    })
  })
})

const context = (key: string, plugin: string): GuestContext => ({
  key,
  plugin,
  bind: () => ({ ports: {}, close: () => undefined }),
})

function refusal(registry: Registry | undefined, given: unknown, key: string, plugin = 'dream') {
  try {
    declarationForm(() => registry)(given, context(key, plugin))
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('the form took it')
}

describe('the guest form of dynamis.points: how a plugin declares a point (C26, PL-I31)', () => {
  const registry = registryOf(OFFICIAL)

  it('takes the contract of a point named under the plugin, taking data, as the member to copy writes it', () => {
    const member = JSON.parse(DECLARATION_EXAMPLE) as { key: string; data: Contract }
    const form = declarationForm(() => registry)
    expect(form(member.data, context(member.key, 'notes'))).toEqual(member.data)
    const mine = contract('dream.sources')
    expect(form(mine, context('dream.sources', 'dream'))).toBe(mine)
  })

  it('refuses a name that does not begin with the name of the plugin', () => {
    expect(refusal(registry, contract('other.sources'), 'other.sources')).toBe(
      'the point other.sources is not named under the plugin: its name begins with dream.',
    )
  })

  it.each(['notification', 'dynamis'])(
    'refuses a plugin named after a host of the application: %s',
    host => {
      expect(refusal(registry, contract(`${host}.mine`), `${host}.mine`, host)).toBe(
        `${host} is a host of the application: a plugin of that name declares no point`,
      )
    },
  )

  it.each(['pure', 'effect'] as const)('refuses a contract whose item is %s, not data', kind => {
    const given = contract('dream.hooks', {
      item: { kind, fields: { run: 'function' }, shape: { kind: 'json' } },
    })
    expect(refusal(registry, given, 'dream.hooks')).toBe(
      'an item of a point a plugin declares is data: item.kind is data, for the code of the plugin reads it through the port points',
    )
  })

  it('refuses a contract the catalog would not count, with the reason of the catalog', () => {
    expect(refusal(registry, contract('dream.sources', { title: '' }), 'dream.sources')).toBe(
      'title is empty or not text',
    )
    expect(refusal(registry, contract('dream.other'), 'dream.sources')).toBe(
      'the name of the contract is not its key dream.sources',
    )
    expect(refusal(registry, 'a contract', 'dream.sources')).toBe(
      'the data is the contract of the point, as the member to copy shows',
    )
  })

  it('refuses a point with keys that gives no shape of a key, or one that is none, and says how one is written', () => {
    const form = declarationForm(() => registry)
    for (const keyShape of [undefined, { kind: 'lower-case' }]) {
      const given = { ...contract('dream.more'), keyShape }
      expect(() => form(given, context('dream.more', 'dream'))).toThrow(
        /^keyShape is the shape of a key/u,
      )
    }
    const { keyShape: _, ...unkeyed } = contract('dream.more', { arity: 'list' })
    expect(form(unkeyed, context('dream.more', 'dream'))).toEqual(unkeyed)
  })

  it('refuses while the catalog cannot be read', () => {
    expect(refusal(undefined, contract('dream.sources'), 'dream.sources')).toBe(
      'the catalog cannot be read now',
    )
  })
})
