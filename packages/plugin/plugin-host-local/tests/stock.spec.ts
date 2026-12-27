import {
  digestBytes,
  packageDigest,
  type ManagedAsset,
  type OperationRecall,
  type PackageReader,
  type TenantCheckOutcome,
  type TenantPublishOutcome,
} from '@omne-harness/assets'
import { declare, install, tree, type Entry } from '@omne-harness/dynamis'
import {
  installStocked,
  STOCK_POINT,
  stockContract,
  stockedAt,
  stockEntry,
  stockFault,
  stockOf,
  type StockItem,
} from '@omne-harness/plugin-host-local'
import { describe, expect, it } from 'vitest'

const encoder = new TextEncoder()
const ANSWERED_FOR = ['some.sources']
const VIEW = {
  point: 'file-view.views',
  key: '.excalidraw',
  id: 'excalidraw',
  title: 'Excalidraw 画布',
  module: 'view.js',
  export: 'view',
}

function item(name: string, over: object = {}): StockItem {
  const manifestText = JSON.stringify({
    schema: 1,
    name,
    summary: `关于 ${name}`,
    client: { members: [VIEW] },
    ...over,
  })
  const files = [
    { path: 'plugin.json', text: manifestText },
    { path: 'view.js', text: 'export const view = () => null' },
  ].map(({ path, text }) => {
    const bytes = encoder.encode(text)
    return { path, bytes: bytes.length, digest: digestBytes(bytes) }
  })
  return { version: packageDigest(files), manifestText, files, directory: `/stock/${name}` }
}

const EMPTY = { serving: [], retiring: [], placed: [], unread: [] }
function registry(entries: readonly Entry[]) {
  const made = install(EMPTY, { fiber: 'stock', generation: 1 }, [
    declare(stockContract),
    ...entries,
  ])
  if (made.kind !== 'installed') throw new Error(made.detail)
  return made.registry
}

describe('what is kept in stock', () => {
  it('is listed by name with where it puts what, which of it is code and what it asks for', () => {
    const vault = item('vault', {
      client: { members: [{ point: 'workspace.convention-view', key: 'vault', data: {} }] },
      server: {
        needs: ['workspace-files'],
        outbound: { hosts: ['example.org'] },
        members: [{ point: 'workspace.conventions', key: 'vault', data: { title: '库' } }],
      },
    })
    const read = stockOf(
      registry([
        stockEntry(vault, ANSWERED_FOR),
        stockEntry(item('excalidraw-view'), ANSWERED_FOR),
      ]),
    )
    if (read.kind !== 'read') throw new Error(read.reason)
    expect(read.plugins.map(each => each.name)).toEqual(['excalidraw-view', 'vault'])
    expect(read.plugins[0]).toMatchObject({
      summary: '关于 excalidraw-view',
      places: [
        {
          side: 'client',
          point: 'file-view.views',
          key: '.excalidraw',
          title: 'Excalidraw 画布',
          code: true,
        },
      ],
      needs: [],
      hosts: [],
    })
    expect(read.plugins[1]).toMatchObject({ needs: ['workspace-files'], hosts: ['example.org'] })
    expect(read.plugins[1]?.places.map(({ side, code, data }) => [side, code, data])).toEqual([
      ['client', false, {}],
      ['server', false, { title: '库' }],
    ])
    expect(read.plugins[0]?.places[0]?.data).toBeNull()
  })

  it('is found by a point and a key, or by a key on any point; what nobody draws finds none', () => {
    const read = stockOf(registry([stockEntry(item('excalidraw-view'), ANSWERED_FOR)]))
    if (read.kind !== 'read') throw new Error(read.reason)
    const names = (asked: Parameters<typeof stockedAt>[1]) =>
      stockedAt(read.plugins, asked).map(each => each.name)
    expect(names({ key: '.excalidraw' })).toEqual(['excalidraw-view'])
    expect(names({ point: 'file-view.views', key: '.excalidraw' })).toEqual(['excalidraw-view'])
    expect(names({ point: 'file-view.views' })).toEqual(['excalidraw-view'])
    expect(names({ point: 'shell.pages', key: '.excalidraw' })).toEqual([])
    expect(names({ key: '.drawio' })).toEqual([])
    expect(names({})).toEqual(['excalidraw-view'])
  })

  it('cannot be read is not that there is none', () => {
    expect(stockOf(undefined).kind).toBe('unavailable')
    expect(stockOf(EMPTY).kind).toBe('unavailable')
    expect(stockOf(registry([]))).toEqual({ kind: 'read', plugins: [] })
  })

  it('a point of its own that a plugin cannot put on, with rules the catalogue counts', () => {
    expect(
      tree(registry([stockEntry(item('excalidraw-view'), ANSWERED_FOR)]), []).problems,
    ).toEqual([])
    expect(stockContract.scopes).toMatchObject({ only: 'deployment', why: 'grants-itself' })
  })

  it.each([
    [
      'an item a person answers for',
      { server: { members: [{ point: 'some.sources', key: 'x', data: {} }] } },
      /some\.sources, which a person answers for/u,
    ],
    [
      'rows an operator has to trust',
      { operator: { rows: [{ id: 'r', title: 't', directory: 'rows', requires: [] }] } },
      /rows an operator/u,
    ],
  ])('%s is refused when it is put, and says which', (_, over, says) => {
    const refused = item('sly', over)
    expect(stockFault(refused, ANSWERED_FOR)).toMatch(says)
    expect(() => stockEntry(refused, ANSWERED_FOR)).toThrow(says)
  })

  it('files that are not those of its version, and a manifest nobody can read, are refused', () => {
    const good = item('excalidraw-view')
    expect(stockFault(good, ANSWERED_FOR)).toBeNull()
    expect(stockFault({ ...good, version: `sha256:${'0'.repeat(64)}` }, ANSWERED_FOR)).toMatch(
      /not those/u,
    )
    expect(stockFault({ ...good, manifestText: '{' }, ANSWERED_FOR)).toMatch(/cannot be read/u)
    expect(stockFault({ ...good, files: good.files.slice(0, 1) }, ANSWERED_FOR)).not.toBeNull()
  })
})

function stocked() {
  const read = stockOf(registry([stockEntry(item('excalidraw-view'), ANSWERED_FOR)]))
  if (read.kind !== 'read') throw new Error(read.reason)
  return read.plugins[0]!
}

type Held = Readonly<{ version: string; enabled: boolean }> | null
type Asker = Readonly<{ tenant: string; principal: string }>

/** The assets of one tenant, as far as installing looks at them. */
function tenant(held: Held, { wasRemoved = false }: Readonly<{ wasRemoved?: boolean }> = {}) {
  const plugin = stocked()
  let now = held
  let isUnread = false
  let hasVersions = held !== null || wasRemoved
  const done = new Map<string, OperationRecall>()
  const asked: (string | undefined)[] = []
  const askers = new Set<string>()
  const by = (asking: Partial<Asker>): void =>
    void askers.add(`${String(asking.principal)} for ${String(asking.tenant)}`)
  /** A publish that is refused uses up its operation: the same one is refused again. */
  const used = new Set<string>()
  let next: 'lost' | null = null
  let meanwhile: Held = null
  const ports = {
    open: () => ({}) as PackageReader,
    management: {
      describe: async (asking: Partial<Asker>): Promise<ManagedAsset> => {
        by(asking)
        if (isUnread) throw new Error('the disk is off')
        return now === null
          ? { kind: 'absent' }
          : ({ kind: 'asset', row: { ...now } } as unknown as ManagedAsset)
      },
      recallById: async ({
        operationId,
        ...asking
      }: { operationId: string } & Partial<Asker>): Promise<OperationRecall> => {
        by(asking)
        return done.get(operationId) ?? { kind: 'absent' }
      },
    },
    publishing: {
      check: async (asking: Partial<Asker>): Promise<TenantCheckOutcome> => {
        by(asking)
        return hasVersions
          ? { kind: 'conflict' }
          : { kind: 'checked', version: 'v', references: [] }
      },
      async publish({
        operationId,
        capability,
        expect: due,
        ...asking
      }: {
        operationId: string
        capability: { category: string; name: string }
        expect?: 'absent' | undefined
      } & Partial<Asker>): Promise<TenantPublishOutcome> {
        by(asking)
        asked.push(due)
        if (meanwhile !== null) {
          now = meanwhile
          return { kind: 'conflict' }
        }
        if (used.has(operationId)) return { kind: 'conflict' }
        if (due === 'absent' && hasVersions) {
          used.add(operationId)
          return { kind: 'conflict' }
        }
        now = { version: plugin.version, enabled: now?.enabled ?? true }
        hasVersions = true
        const outcome = {
          kind: 'published',
          version: plugin.version,
          holdingRef: 'h',
          changed: true,
        } as const
        done.set(operationId, {
          kind: 'publish',
          capability,
          version: plugin.version,
          outcome,
        } as OperationRecall)
        return next === 'lost' ? { kind: 'unknown', operationId } : outcome
      },
    },
  }
  return {
    asked,
    askers,
    plugin,
    held: () => now,
    set: (next: Held | 'unread') => {
      isUnread = next === 'unread'
      if (next !== 'unread') now = next
    },
    nextIs: (outcome: typeof next) => void (next = outcome),
    meanwhile: (by: Held) => void (meanwhile = by),
    done,
    install: (
      operationId = 'op',
      replace = false,
      choose: Parameters<typeof installStocked>[1]['choose'] = () => plugin,
    ) =>
      installStocked(ports as never, {
        tenant: 't',
        principal: 'p',
        operationId,
        name: plugin.name,
        choose,
        replace,
      }),
  }
}

describe('installing one, by what the tenant holds under its name', () => {
  it.each<readonly [string, Held, boolean]>([
    ['nothing', null, false],
    ['nothing any more', null, true],
    ['another version', { version: 'sha256:mine', enabled: true }, false],
  ])('%s: everything is asked and done for whoever asked', async (_said, held, wasRemoved) => {
    const t = tenant(held, { wasRemoved })
    await t.install('op', true)
    await t.install('op', true)
    expect([...t.askers]).toEqual(['p for t'])
  })

  it.each([
    { category: 'plugin', name: 'another' },
    { category: 'skill', name: 'excalidraw-view' },
  ])('an operation that published $category $name is not taken for this one', async capability => {
    const t = tenant(null)
    const outcome = { kind: 'published', version: 'v', holdingRef: 'h', changed: true }
    t.done.set('op', {
      kind: 'publish',
      capability,
      version: 'v',
      outcome,
    } as unknown as OperationRecall)
    expect(await t.install('op')).toEqual({ kind: 'operation-conflict' })
    expect(t.asked).toEqual([])
  })

  it('nothing: it is published as new, and held', async () => {
    const t = tenant(null)
    expect(await t.install()).toEqual({
      kind: 'installed',
      version: t.plugin.version,
      recalled: false,
      now: 'enabled',
    })
    expect(t.asked).toEqual(['absent'])
    expect(t.held()).toEqual({ version: t.plugin.version, enabled: true })
  })

  it('nothing any more, though it was held once: it is held again', async () => {
    const t = tenant(null, { wasRemoved: true })
    expect((await t.install()).kind).toBe('installed')
    expect(t.held()?.enabled).toBe(true)
  })

  it('this version, enabled: nothing changes', async () => {
    const { plugin } = tenant(null)
    const t = tenant({ version: plugin.version, enabled: true })
    expect(await t.install()).toEqual({
      kind: 'unchanged',
      version: plugin.version,
      now: 'enabled',
    })
    expect(t.asked).toEqual([])
  })

  it('this version, disabled: it says so and does not enable it, asked to replace or not', async () => {
    const { plugin } = tenant(null)
    for (const replace of [false, true]) {
      const t = tenant({ version: plugin.version, enabled: false })
      expect(await t.install('op', replace)).toMatchObject({ kind: 'unchanged', now: 'disabled' })
      expect(t.asked).toEqual([])
      expect(t.held()?.enabled).toBe(false)
    }
  })

  it('something else, such as one a person changed: it stays, and both versions are told', async () => {
    const t = tenant({ version: 'sha256:mine', enabled: true })
    expect(await t.install()).toEqual({
      kind: 'differs',
      held: 'sha256:mine',
      stocked: t.plugin.version,
    })
    expect(t.asked).toEqual([])
    expect(t.held()?.version).toBe('sha256:mine')
  })

  it('something else, asked to replace: it is replaced, and stays disabled where it was', async () => {
    const t = tenant({ version: 'sha256:mine', enabled: false })
    expect(await t.install('op', true)).toMatchObject({ kind: 'installed', now: 'disabled' })
    expect(t.held()).toEqual({ version: t.plugin.version, enabled: false })
  })

  it('one that came between the look and the write is not written over', async () => {
    const t = tenant(null)
    t.meanwhile({ version: 'sha256:theirs', enabled: true })
    expect(await t.install()).toEqual({ kind: 'conflict' })
    expect(t.held()?.version).toBe('sha256:theirs')
    expect(await t.install('again')).toMatchObject({ kind: 'differs', held: 'sha256:theirs' })
    expect(t.asked).toEqual(['absent'])
  })

  it('an answer that was lost, sent again under the same name, is recognized and installs once', async () => {
    const t = tenant(null)
    t.nextIs('lost')
    expect(await t.install('op')).toEqual({ kind: 'unknown', operationId: 'op' })
    t.nextIs(null)
    expect(await t.install('op')).toEqual({
      kind: 'installed',
      version: t.plugin.version,
      recalled: true,
      now: 'enabled',
    })
    expect(t.asked).toHaveLength(1)
  })

  it('sent again it answers for what was done then, though the deployment carries another version now, or none', async () => {
    const t = tenant(null)
    await t.install('op')
    for (const now of [
      { kind: 'not-stocked' },
      { kind: 'other-version', stocked: 'sha256:newer' },
      { kind: 'unavailable' },
    ] as const) {
      expect(await t.install('op', false, () => now)).toMatchObject({
        kind: 'installed',
        version: t.plugin.version,
        recalled: true,
      })
      expect(await t.install('new', false, () => now)).toEqual(now)
    }
    expect(t.asked).toHaveLength(1)
  })

  it.each<readonly [string, Held | 'unread', string]>([
    ['disabled since', { version: '', enabled: false }, 'disabled'],
    ['removed since', null, 'removed'],
    ['replaced since', { version: 'sha256:mine', enabled: true }, 'replaced'],
    ['not to be read now', 'unread', 'unread'],
  ])('sent again when it is %s, it says that and not that it is enabled', async (_, held, now) => {
    const t = tenant(null)
    await t.install('op')
    t.set(
      held !== null && held !== 'unread' && held.version === ''
        ? { ...held, version: t.plugin.version }
        : held,
    )
    expect(await t.install('op')).toMatchObject({ kind: 'installed', recalled: true, now })
  })

  it('a name of an operation that did something else is refused', async () => {
    const t = tenant(null)
    t.done.set('op', { kind: 'remove' } as OperationRecall)
    expect(await t.install('op')).toEqual({ kind: 'operation-conflict' })
    expect(t.asked).toEqual([])
  })

  it.each(['denied', 'unavailable'] as const)('%s while looking is told as that', async kind => {
    const t = tenant(null)
    t.done.set('op', { kind })
    expect(await t.install('op')).toEqual({ kind })
  })

  it('names the point it is kept on', () => {
    expect(stockEntry(item('excalidraw-view'), ANSWERED_FOR)).toMatchObject({
      point: STOCK_POINT,
      key: 'excalidraw-view',
      scope: [],
    })
  })
})
