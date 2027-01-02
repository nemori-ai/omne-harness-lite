import type { TenantSettingsPort } from '@omne-harness/assets-access'
import {
  compareRows,
  readRowCursor,
  rowCursorOf,
  type SettingsRowKey,
} from '@omne-harness/settings'
import { describe, expect, it } from 'vitest'
import { unifySettings } from '../../../src/rows/assets-access/settings.ts'
import type { SecretSettings, SecretView, SettingView } from '../../../src/rows/settings/ports.ts'
import { fixtureTenant } from '../../entry/support.ts'

const A = fixtureTenant('a')
const principal = {} as never
const declaration = {
  title: 't',
  purpose: 'p',
  appliesAt: 'a',
  clearEffect: 'c',
  group: { id: 'g', title: 'G', description: 'Group' },
}
const WEB = { kind: 'asset', category: 'web-search', name: 'Exa' } as const
const SHELL = { kind: 'asset', category: 'tool', name: 'Shell' } as const
const CALENDAR = {
  kind: 'independent',
  providerId: 'calendar',
  definitionId: 'environment',
} as const
type Owner = SettingView['owner']
type OwnerQuery = Parameters<TenantSettingsPort['describe']>[0]['owner']

function sameOwner(owner: Owner, query: OwnerQuery): boolean {
  if (owner.kind === 'asset' && query.kind === 'asset') return owner.name === query.name
  return (
    owner.kind === 'independent' &&
    query.kind === 'independent' &&
    owner.providerId === query.providerId &&
    owner.definitionId === query.definitionId
  )
}

function secret(item: string): SecretView {
  return {
    owner: WEB,
    item,
    revision: '0',
    declaration,
    kind: 'secret',
    own: 'unset',
    official: 'unset',
    editable: { kind: 'yes' },
  }
}
function ordinary(item: string, owner: Owner = SHELL): SettingView {
  return {
    owner,
    item,
    revision: '3',
    declaration,
    kind: 'ordinary',
    valueSchema: { type: 'integer' },
    default: { kind: 'unset' },
    own: { kind: 'unset' },
    effective: { value: { kind: 'unset' }, source: null },
    lockedBy: null,
    editable: { kind: 'yes' },
  }
}

const placeOf = ({ owner, item }: SettingView): SettingsRowKey => ({
  target:
    owner.kind === 'asset' ? [owner.category, owner.name] : [owner.providerId, owner.definitionId],
  item,
})

type Refused = Readonly<{ kind: 'denied' | 'unavailable' | 'conflict' | 'not-visible' }>
type Calls = string[]

function secretFace(
  items: readonly SecretView[],
  calls: Calls,
  refuse: Partial<Record<keyof SecretSettings, Refused>> = {},
): SecretSettings {
  const find = (asset: { name: string }, item: string) =>
    items.find(view => sameOwner(view.owner, { kind: 'asset', ...asset }) && view.item === item)
  return {
    list: async input => {
      calls.push('secret.list')
      if (refuse.list !== undefined) return refuse.list as never
      const { asset } = input
      return {
        kind: 'listed',
        items: items.filter(
          view => asset === undefined || sameOwner(view.owner, { kind: 'asset', ...asset }),
        ),
      }
    },
    describe: async input => {
      calls.push('secret.describe')
      if (refuse.describe !== undefined) return refuse.describe
      const found = find(input.asset, input.item)
      return found === undefined ? { kind: 'not-visible' } : { kind: 'described', item: found }
    },
    set: async input => {
      calls.push(`secret.set:${input.secret}`)
      return find(input.asset, input.item) === undefined
        ? { kind: 'not-visible' }
        : { kind: 'written', revision: '0' }
    },
    clear: async input => {
      calls.push('secret.clear')
      return find(input.asset, input.item) === undefined
        ? { kind: 'not-visible' }
        : { kind: 'written', revision: '0' }
    },
  }
}

function catalogFace(
  items: readonly SettingView[],
  calls: Calls,
  refuse: Refused | null = null,
): TenantSettingsPort {
  const find = (owner: OwnerQuery, item: string) =>
    items.find(view => sameOwner(view.owner, owner) && view.item === item)
  return {
    list: async input => {
      calls.push(`catalog.list:${String(input.after)}:${String(input.limit)}`)
      if (refuse !== null) return refuse
      const from = input.after === null ? null : readRowCursor(input.after)
      if (from === undefined) return { kind: 'unavailable' }
      const { scope } = input
      const asset = scope.kind === 'asset' ? scope.asset : undefined
      const selected = items.filter(
        view =>
          view.owner.kind === scope.kind &&
          (asset === undefined || sameOwner(view.owner, { kind: 'asset', ...asset })),
      )
      if (asset !== undefined && selected.length === 0) return { kind: 'not-visible' }
      const left = selected
        .filter(view => from === null || compareRows(placeOf(view), from) > 0)
        .toSorted((a, b) => compareRows(placeOf(a), placeOf(b)))
      const page = left.slice(0, Math.min(Math.max(input.limit, 1), 100))
      return {
        kind: 'listed',
        items: page,
        next: page.length < left.length ? rowCursorOf(placeOf(page.at(-1)!)) : null,
        completeness: 'complete',
      }
    },
    describe: async input => {
      calls.push('catalog.describe')
      if (refuse !== null) return refuse
      const found = find(input.owner, input.item)
      return found === undefined ? { kind: 'not-visible' } : { kind: 'described', item: found }
    },
    set: async input => {
      calls.push(`catalog.set:${input.value.kind}`)
      if (refuse !== null) return refuse
      return find(input.owner, input.item) === undefined
        ? { kind: 'not-visible' }
        : { kind: 'written', revision: '4' }
    },
    clear: async input => {
      calls.push('catalog.clear')
      if (refuse !== null) return refuse
      return find(input.owner, input.item) === undefined
        ? { kind: 'not-visible' }
        : { kind: 'written', revision: '4' }
    },
  }
}

type Setup = Readonly<{
  secrets?: readonly SecretView[] | null
  catalog?: readonly SettingView[] | null
  secretRefuse?: Partial<Record<keyof SecretSettings, Refused>>
  catalogRefuse?: Refused | null
}>

function port(setup: Setup = {}) {
  const calls: Calls = []
  const secrets = setup.secrets === undefined ? [secret('apiKey')] : setup.secrets
  const catalog = setup.catalog === undefined ? [ordinary('limits.lines')] : setup.catalog
  const s = secrets === null ? undefined : secretFace(secrets, calls, setup.secretRefuse)
  const c = catalog === null ? undefined : catalogFace(catalog, calls, setup.catalogRefuse ?? null)
  return {
    calls,
    port: unifySettings({ secrets: () => s, catalog: () => c, reading: () => undefined }),
  }
}

const item = (owner: OwnerQuery, name: string) => ({ principal, tenant: A, owner, item: name })
const write = (owner: OwnerQuery, name: string, expectedRevision: string) => ({
  ...item(owner, name),
  operation: 'op-1',
  expectedRevision,
})
const listOf = (after: string | null, limit: number, asset?: { name: string }) => ({
  principal,
  tenant: A,
  scope: asset === undefined ? ({ kind: 'asset' } as const) : ({ kind: 'asset', asset } as const),
  after,
  limit,
})
const names = (answer: Awaited<ReturnType<TenantSettingsPort['list']>>) =>
  answer.kind === 'listed' ? answer.items.map(view => view.item) : answer.kind

describe('the unified settings port: describe', () => {
  it('answers the secret face when it describes the item, without asking the catalog', async () => {
    const p = port()
    expect(await p.port.describe(item(WEB, 'apiKey'))).toEqual({
      kind: 'described',
      item: secret('apiKey'),
    })
    expect(p.calls).toEqual(['secret.describe'])
  })

  it('asks the catalog when the secret face does not see the item', async () => {
    const p = port()
    expect(await p.port.describe(item(SHELL, 'limits.lines'))).toEqual({
      kind: 'described',
      item: ordinary('limits.lines'),
    })
    expect(p.calls).toEqual(['secret.describe', 'catalog.describe'])
  })

  it('answers any other refusal of the secret face as it is', async () => {
    const p = port({ secretRefuse: { describe: { kind: 'denied' } } })
    expect(await p.port.describe(item(SHELL, 'limits.lines'))).toEqual({ kind: 'denied' })
    expect(p.calls).toEqual(['secret.describe'])
  })
})

describe('the unified settings port: set', () => {
  const secretValue = { kind: 'secret', secret: 'sentinel-unify' } as const
  const ordinaryValue = { kind: 'ordinary', value: 5 } as const

  it('a secret value to a secret item at revision 0 is written by the secret face', async () => {
    const p = port()
    expect(await p.port.set({ ...write(WEB, 'apiKey', '0'), value: secretValue })).toEqual({
      kind: 'written',
      revision: '0',
    })
    expect(p.calls).toEqual(['secret.set:sentinel-unify'])
  })

  it('a secret value with a revision other than 0 is a conflict, before any face', async () => {
    const p = port()
    expect(await p.port.set({ ...write(WEB, 'apiKey', '1'), value: secretValue })).toEqual({
      kind: 'conflict',
    })
    expect(p.calls).toEqual([])
  })

  it('a secret value to an item the catalog knows is invalid', async () => {
    const p = port()
    expect(await p.port.set({ ...write(SHELL, 'limits.lines', '0'), value: secretValue })).toEqual({
      kind: 'invalid',
    })
    expect(p.calls).toEqual(['secret.set:sentinel-unify', 'catalog.describe'])
  })

  it('a secret value to an item no face knows is not-visible', async () => {
    const p = port()
    expect(await p.port.set({ ...write(SHELL, 'nothing', '0'), value: secretValue })).toEqual({
      kind: 'not-visible',
    })
  })

  it('another value goes to the catalog face', async () => {
    const p = port()
    expect(
      await p.port.set({ ...write(SHELL, 'limits.lines', '3'), value: ordinaryValue }),
    ).toEqual({ kind: 'written', revision: '4' })
    expect(p.calls).toEqual(['catalog.set:ordinary'])
  })

  it('another value to a secret item is invalid; to an item no face knows is not-visible', async () => {
    const p = port()
    expect(await p.port.set({ ...write(WEB, 'apiKey', '0'), value: ordinaryValue })).toEqual({
      kind: 'invalid',
    })
    expect(p.calls).toEqual(['catalog.set:ordinary', 'secret.describe'])
    expect(await p.port.set({ ...write(SHELL, 'nothing', '0'), value: ordinaryValue })).toEqual({
      kind: 'not-visible',
    })
  })
})

describe('the unified settings port: clear', () => {
  it('clears a secret item at revision 0 through the secret face', async () => {
    const p = port()
    expect(await p.port.clear(write(WEB, 'apiKey', '0'))).toEqual({
      kind: 'written',
      revision: '0',
    })
    expect(p.calls).toEqual(['secret.clear'])
  })

  it('a secret item with a revision other than 0 is a conflict, and nothing is cleared', async () => {
    const p = port()
    expect(await p.port.clear(write(WEB, 'apiKey', '2'))).toEqual({ kind: 'conflict' })
    expect(p.calls).toEqual(['secret.describe'])
  })

  it('an item the secret face does not see is cleared by the catalog, at any revision', async () => {
    for (const revision of ['0', '3']) {
      const p = port()
      expect(await p.port.clear(write(SHELL, 'limits.lines', revision))).toEqual({
        kind: 'written',
        revision: '4',
      })
      expect(p.calls.at(-1)).toBe('catalog.clear')
    }
  })
})

describe('the unified settings port: a source that is not there', () => {
  it('without the catalog face, secret items are still described, set and cleared; the rest is unavailable', async () => {
    const p = port({ catalog: null })
    expect((await p.port.describe(item(WEB, 'apiKey'))).kind).toBe('described')
    expect(
      await p.port.set({
        ...write(WEB, 'apiKey', '0'),
        value: { kind: 'secret', secret: 'sentinel-unify' },
      }),
    ).toEqual({ kind: 'written', revision: '0' })
    expect(await p.port.clear(write(WEB, 'apiKey', '0'))).toEqual({
      kind: 'written',
      revision: '0',
    })
    expect(await p.port.describe(item(SHELL, 'limits.lines'))).toEqual({ kind: 'unavailable' })
    expect(
      await p.port.set({
        ...write(SHELL, 'limits.lines', '3'),
        value: { kind: 'ordinary', value: 1 },
      }),
    ).toEqual({ kind: 'unavailable' })
    expect(await p.port.clear(write(SHELL, 'limits.lines', '3'))).toEqual({ kind: 'unavailable' })
    expect(await p.port.list(listOf(null, 10))).toEqual({ kind: 'unavailable' })
  })

  it('without the secret face, every step that needs it is unavailable', async () => {
    const p = port({ secrets: null })
    expect(await p.port.describe(item(SHELL, 'limits.lines'))).toEqual({ kind: 'unavailable' })
    expect(await p.port.list(listOf(null, 10))).toEqual({ kind: 'unavailable' })
    expect(await p.port.clear(write(SHELL, 'limits.lines', '3'))).toEqual({ kind: 'unavailable' })
    expect(
      await p.port.set({ ...write(SHELL, 'nothing', '0'), value: { kind: 'ordinary', value: 1 } }),
    ).toEqual({ kind: 'unavailable' })
  })
})

describe('the unified settings port: list pages', () => {
  const three = [secret('s.a'), secret('s.b'), secret('s.c')]
  const catalog = [ordinary('c.a'), ordinary('c.b'), ordinary('c.c')]
  const all = ['c.a', 'c.b', 'c.c', 's.a', 's.b', 's.c']

  it.each([1, 2, 3, 4, 5, 6, 100])(
    'pages of %i: each row once and in the order of its asset, the secrets of an asset nobody holds among them',
    async limit => {
      const p = port({ secrets: three, catalog })
      const rows: string[] = []
      let after: string | null = null
      do {
        const page: Awaited<ReturnType<TenantSettingsPort['list']>> = await p.port.list(
          listOf(after, limit),
        )
        if (page.kind !== 'listed') throw new Error(page.kind)
        expect(page.items.length).toBeLessThanOrEqual(limit)
        expect(page.completeness).toBe('complete')
        rows.push(...page.items.map(view => view.item))
        after = page.next
      } while (after !== null)
      expect(rows).toEqual(all)
    },
  )

  it('a cursor it does not recognise answers what the catalog answers for a bad cursor', async () => {
    const p = port({ secrets: three, catalog })
    for (const after of ['5', 'c:', 's:2', '[]'])
      expect(await p.port.list(listOf(after, 2))).toEqual({ kind: 'unavailable' })
    expect(p.calls).not.toContain('secret.list')
  })

  it('a catalog that cannot be read makes the whole list unavailable, not a page of secret items', async () => {
    const p = port({ secrets: three, catalog, catalogRefuse: { kind: 'unavailable' } })
    expect(await p.port.list(listOf(null, 10))).toEqual({ kind: 'unavailable' })
    for (const kind of ['denied', 'conflict'] as const)
      expect(
        await port({ secrets: three, catalog, catalogRefuse: { kind } }).port.list(
          listOf(null, 10),
        ),
      ).toEqual({ kind })
  })

  it('a secret face that refuses answers its refusal as it is, and no page without its secrets', async () => {
    for (const kind of ['denied', 'unavailable'] as const) {
      const p = port({ secrets: three, catalog, secretRefuse: { list: { kind } } })
      expect(await p.port.list(listOf(null, 10))).toEqual({ kind })
    }
  })

  it('with an asset filter: no secret item and a catalog that does not see the asset is not-visible', async () => {
    const p = port({ secrets: three, catalog })
    expect(await p.port.list(listOf(null, 10, { name: 'Nope' }))).toEqual({ kind: 'not-visible' })
  })

  it('with an asset filter: secret items and a catalog that does not see the asset list the secret items only', async () => {
    const p = port({ secrets: three, catalog })
    expect(await p.port.list(listOf(null, 10, { name: 'Exa' }))).toEqual({
      kind: 'listed',
      items: three,
      next: null,
      completeness: 'complete',
    })
  })

  it('with an asset filter: its settings and its secrets come together', async () => {
    const p = port({ secrets: three, catalog: [...catalog, ordinary('w.a', WEB)] })
    const listed = await p.port.list(listOf(null, 10, { name: 'Exa' }))
    expect(names(listed)).toEqual(['s.a', 's.b', 's.c', 'w.a'])
    expect(listed).toMatchObject({ next: null, completeness: 'complete' })
  })

  it('a limit below one or above the catalog budget is held to the same bounds as the catalog', async () => {
    const p = port({ secrets: three, catalog })
    expect(names(await p.port.list(listOf(null, 0)))).toEqual(['c.a'])
    const many = Array.from({ length: 120 }, (_, index) =>
      secret(`s.${String(index).padStart(3, '0')}`),
    )
    const q = port({ secrets: many, catalog })
    const page = await q.port.list(listOf(null, 1000))
    expect(names(page)).toHaveLength(100)
    expect(page.kind === 'listed' && page.next).toEqual(expect.any(String))
  })
})

describe('the unified settings port: a secret item the catalog declares', () => {
  const KEYED = { kind: 'asset', category: 'mcp', name: 'keyed' } as const
  const facts: SecretView = { ...secret('credential'), owner: KEYED, own: 'available' }
  const declared: SecretView = {
    ...facts,
    own: 'unreadable',
    official: 'unreadable',
    editable: { kind: 'no', reason: 'not-a-source' },
  }

  it('a list of the whole category: the row carries what the secret face describes, read once for the page', async () => {
    const calls: Calls = []
    const unified = unifySettings({
      secrets: () => secretFace([facts], calls),
      catalog: () => catalogFace([declared, ordinary('target', KEYED)], calls),
      reading: () => undefined,
    })
    expect(await unified.list(listOf(null, 10))).toMatchObject({
      kind: 'listed',
      items: [facts, ordinary('target', KEYED)],
    })
    expect(calls).toEqual(['catalog.list:null:10', 'secret.list'])
  })

  it('a list of one asset: a secret item the secret face already listed is not listed again', async () => {
    const calls: Calls = []
    const unified = unifySettings({
      secrets: () => secretFace([facts], calls),
      catalog: () => catalogFace([declared, ordinary('target', KEYED)], calls),
      reading: () => undefined,
    })
    expect(await unified.list(listOf(null, 10, { name: 'keyed' }))).toMatchObject({
      kind: 'listed',
      items: [facts, ordinary('target', KEYED)],
    })
    expect(calls).not.toContain('secret.describe')
  })
})

describe('the unified settings port: one list reads the catalog through one reading', () => {
  const given: unknown[] = []
  let opened = 0
  const reading = { read: async () => ({ kind: 'rejected', reason: 'closing' }) as const }
  const secrets = secretFace([secret('apiKey')], [])
  const catalog = catalogFace([ordinary('limits.lines')], [])
  const unified = unifySettings({
    secrets: () => ({
      ...secrets,
      list: async input => (given.push(input.reading), secrets.list(input)),
    }),
    catalog: () => ({
      ...catalog,
      list: async (input, over) => (given.push(over), catalog.list(input)),
    }),
    reading: () => ((opened += 1), reading),
  })

  it.each([
    ['the first page', null, 10],
    ['a later page', rowCursorOf({ target: ['tool', 'Shell'], item: null }), 10],
  ] as const)('%s', async (_name, after, limit) => {
    given.length = 0
    opened = 0
    expect(await unified.list(listOf(after, limit))).toMatchObject({ kind: 'listed' })
    expect(opened).toBe(1)
    expect(given).toEqual([reading, reading])
  })
})

describe('the unified settings port: an independent setting never reaches the secret face', () => {
  const calendar = [ordinary('timezone', CALENDAR)]

  it('lists the independent settings from the catalog alone', async () => {
    const p = port({ catalog: [...calendar, ordinary('limits.lines')] })
    const listed = await p.port.list({ ...listOf(null, 10), scope: { kind: 'independent' } })
    expect(names(listed)).toEqual(['timezone'])
    expect(p.calls).toEqual(['catalog.list:null:10'])
  })

  it('describes, sets and clears an independent item through the catalog alone', async () => {
    const p = port({ catalog: calendar })
    expect((await p.port.describe(item(CALENDAR, 'timezone'))).kind).toBe('described')
    expect(
      await p.port.set({
        ...write(CALENDAR, 'timezone', '3'),
        value: { kind: 'ordinary', value: 'Asia/Tokyo' },
      }),
    ).toEqual({ kind: 'written', revision: '4' })
    expect(await p.port.clear(write(CALENDAR, 'timezone', '3'))).toEqual({
      kind: 'written',
      revision: '4',
    })
    expect(
      await p.port.set({
        ...write(CALENDAR, 'nothing', '0'),
        value: { kind: 'secret', secret: 'sentinel-unify' },
      }),
    ).toEqual({ kind: 'not-visible' })
    expect(p.calls.some(call => call.startsWith('secret'))).toBe(false)
  })
})
