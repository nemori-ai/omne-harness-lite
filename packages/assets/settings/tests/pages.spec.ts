import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  comparePageKeys,
  createTenantSettings,
  defineSettings,
  independentPageKey,
  type SettingListScope,
  type SettingsPageKey,
  type SettingsTargetView,
  type TenantSettingsPermissions,
} from '../src/index.ts'

const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'0'.repeat(26)}`, account: `acc_${'a'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('tenant fixture')
const tenant = parsed.value
const ITEMS = ['address', 'limit', 'name']
const defined = defineSettings({
  providerId: 'fixture',
  definitionId: 'three',
  version: '1',
  groups: [{ id: 'g', parentId: null, title: 'G', description: 'Group', order: 0 }],
  items: ITEMS.map(id => ({
    id,
    groupId: 'g',
    category: 'preference',
    presentation: {
      title: id,
      description: 'What it does',
      impact: 'Used on the next read',
      clear: 'The outer value applies again',
      adoption: 'next-read' as const,
    },
    valueSchema: { type: 'string' },
    default: { kind: 'value', value: 'x' },
    merge: 'override',
    sensitivity: 'ordinary',
  })),
})
if (defined.kind !== 'defined') throw new Error('definition fixture')
const { definition } = defined

const common = {
  definition,
  definitionRef: {
    providerId: 'fixture',
    definitionId: 'three',
    version: '1',
    digest: '0'.repeat(64),
  },
  ownerRevision: 1,
  enabled: true,
  sources: [],
  grants: [],
  state: { revision: 1, sources: [] },
}
const assetView = (category: string, name: string): SettingsTargetView =>
  ({
    ...common,
    target: { kind: 'asset', holdingRef: `${category}-${name}`, scopeRef: 't' },
    asset: { category, name },
  }) as SettingsTargetView
const independentView = (definitionId: string, holdingRef?: string): SettingsTargetView =>
  ({
    ...common,
    target: {
      kind: 'independent',
      providerId: 'fixture',
      definitionId,
      scopeRef: 't',
      ...(holdingRef === undefined ? {} : { holdingRef }),
    },
  }) as SettingsTargetView
const keyOf = ({ target, asset }: SettingsTargetView): SettingsPageKey =>
  target.kind === 'independent' ? independentPageKey(target) : [asset!.category, asset!.name]
const nameOf = (at: number) => `n${String(at).padStart(3, '0')}`

/** A catalog that answers pages, each captured anew; `most` targets of one are what a capture has room for. */
function world(held: SettingsTargetView[], most = 100) {
  const pages: (SettingsPageKey | null)[] = []
  let changes = 0
  let before: (read: number) => void = () => {}
  const face = createTenantSettings<null>({
    deploymentRef: 'deployment',
    principals: { admit: async () => 'allowed' },
    catalog: {
      async read(_tenant, { page }) {
        if (page === undefined) return { kind: 'rejected', reason: 'limit_exceeded' }
        before(pages.length)
        pages.push(page.after)
        const { after, inclusive, limit, categories } = page
        const left = held
          .filter(({ target, asset }) => {
            return target.kind === page.kind && (categories?.includes(asset!.category) ?? true)
          })
          .filter(view => {
            const order = after === null ? 1 : comparePageKeys(keyOf(view), after)
            return order > 0 || (order === 0 && inclusive === true)
          })
          .toSorted((a, b) => comparePageKeys(keyOf(a), keyOf(b)))
        const views = left.slice(0, Math.min(limit, most))
        return {
          scopeKey: 't',
          revision: '1',
          views,
          completeness: 'complete',
          unavailableProviders: [],
          page: {
            next: views.length < left.length ? keyOf(views.at(-1)!) : null,
            extent: String(changes),
          },
        }
      },
      heldTarget: async () => undefined,
    },
    permissions: {} as TenantSettingsPermissions,
    settle: async () => {},
    writer: { write: async () => ({ kind: 'rejected', reason: 'unavailable' }) },
  })
  return {
    face,
    pages,
    /** What is done before one page is captured. */
    beforePage(then: (read: number) => void) {
      before = then
    },
    hold(view: SettingsTargetView) {
      held.push(view)
      changes += 1
    },
    drop(name: string) {
      const at = held.findIndex(({ asset }) => asset?.name === name)
      held.splice(at, 1)
      changes += 1
    },
    async listed(scope: SettingListScope, limit = 100) {
      const rows: string[] = []
      let after: string | null = null
      do {
        const page: Awaited<ReturnType<typeof face.list>> = await face.list({
          principal: null,
          tenant,
          scope,
          after,
          limit,
        })
        if (page.kind !== 'listed') throw new Error(page.kind)
        expect(page.items.length).toBeLessThanOrEqual(limit)
        for (const { owner, item } of page.items)
          rows.push(
            owner.kind === 'asset'
              ? `${owner.category}/${owner.name}/${item}`
              : `${owner.definitionId}/${item}`,
          )
        after = page.next
      } while (after !== null)
      return rows
    },
  }
}
const rowsOf = (category: string, names: readonly string[]) =>
  names.flatMap(name => ITEMS.map(item => `${category}/${name}/${item}`))
const ALL: SettingListScope = { kind: 'asset' }

describe('a list of more targets than one capture takes', () => {
  it.each([
    [300, 100, 100],
    [300, 100, 7],
    [130, 20, 100],
    [5, 1, 2],
  ])(
    'of %i targets, %i to a capture and %i rows to a page, has every row once and in order',
    async (count, most, limit) => {
      const names = Array.from({ length: count }, (_, at) => nameOf(at))
      const w = world(names.map(name => assetView('tool', name)).toReversed(), most)
      expect(await w.listed(ALL, limit)).toEqual(rowsOf('tool', names))
    },
  )

  it('names of which one begins another keep their places over pages', async () => {
    const names = ['a', 'a-b', 'a.b', 'a0', 'ab', 'b']
    const w = world(names.map(name => assetView('tool', name)))
    for (const limit of [1, 2, 4]) expect(await w.listed(ALL, limit)).toEqual(rowsOf('tool', names))
  })

  it('a row there all along is there once, whatever comes or goes before it between two pages', async () => {
    const names = Array.from({ length: 60 }, (_, at) => nameOf(at))
    const w = world(names.map(name => assetView('tool', name)))
    w.beforePage(read => {
      if (read === 2) w.drop(nameOf(3))
      if (read === 4) w.hold(assetView('tool', 'a-first'))
      if (read === 6) w.hold(assetView('tool', 'z-last'))
    })
    const rows = await w.listed(ALL, 10)
    expect(rows).toEqual(rowsOf('tool', [...names, 'z-last']))
  })

  it('two holdings that bring settings of one name have their rows each, over pages too', async () => {
    const w = world([
      independentView('shop', 'held-1'),
      independentView('shop', 'held-2'),
      independentView('time'),
    ])
    for (const limit of [1, 2, 100])
      expect(await w.listed({ kind: 'independent' }, limit)).toEqual(
        ['shop', 'shop', 'time'].flatMap(name => ITEMS.map(item => `${name}/${item}`)),
      )
  })

  it('of one category captures that category alone', async () => {
    const w = world([...'abc'].map(name => assetView(name === 'b' ? 'mcp' : 'tool', name)))
    expect(await w.listed({ kind: 'asset', category: 'mcp' })).toEqual(rowsOf('mcp', ['b']))
    expect(w.pages).toHaveLength(1)
  })
})

describe('who takes what is not there for not there', () => {
  const asked = {
    principal: null,
    tenant,
    owner: { kind: 'independent', providerId: 'fixture', definitionId: 'domain-250' },
    item: 'name',
  } as const
  const many = () => Array.from({ length: 300 }, (_, at) => independentView(`domain-${String(at)}`))

  it('reads every page before the answer', async () => {
    const w = world(many())
    expect(await w.face.describe(asked)).toMatchObject({ kind: 'described' })
    expect(w.pages).toHaveLength(3)
  })

  it('begins again when a target came between two pages, for it may stand before the page that was read', async () => {
    const w = world(
      many().filter(({ target }) => JSON.stringify(target).includes('-250') === false),
    )
    w.beforePage(read => {
      if (read === 2) w.hold(independentView('domain-250'))
    })
    expect(await w.face.describe(asked)).toMatchObject({ kind: 'described' })
  })

  it('is told that it is not known, and not that it is not there, when targets go on coming', async () => {
    const w = world(many())
    let made = 0
    w.beforePage(() => w.hold(independentView(`late-${String((made += 1))}`)))
    expect(await w.face.describe({ ...asked, item: 'nowhere' })).toEqual({ kind: 'unavailable' })
    expect(w.pages.length).toBeLessThan(10)
  })
})
