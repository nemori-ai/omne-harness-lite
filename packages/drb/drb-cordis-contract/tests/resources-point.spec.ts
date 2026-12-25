import { Context, type Fiber } from '@deepseek-ai/cordis'
import {
  DRB_RESOURCES_POINT,
  type ResourceKind,
  type ResourceKinds,
  type TenantId,
} from '@omne-harness/drb-contract'
import { CATALOG, list, type Contract } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import {
  DrbResourcesService,
  drbResourcesKey,
  putResourceKind,
  resourcesOn,
} from '@omne-harness/drb-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'

const T1 = 'tenant-1' as TenantId
const T2 = 'tenant-2' as TenantId
const scopeOf = (tenant: string) => ['tenant', tenant]

class Resources extends DrbResourcesService {
  private readonly kinds: ResourceKinds
  constructor(ctx: Context) {
    super(ctx)
    this.kinds = resourcesOn(ctx.get(dynamisKey) as DynamisService, scopeOf)
  }
  lookup(name: string, tenant: TenantId) {
    return this.kinds.lookup(name, tenant)
  }
  list(tenant: TenantId) {
    return this.kinds.list(tenant)
  }
}

const kind = (title: string): ResourceKind => ({
  title,
  reference: `one ${title} by its id`,
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: title }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'none' }),
  changes: async () => ({ state: 'query-only', how: 'read it' }),
  contributes: async () => ({ roots: [], layer: [] }),
  settle: async () => ({ state: 'done' }),
})

async function world() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(Resources)
  const registering = (name: string, key: string, item: unknown): Fiber =>
    root.plugin({
      name,
      inject: [drbResourcesKey],
      apply(ctx: Context) {
        ;(ctx.get(drbResourcesKey) as Resources).register(key, item as ResourceKind)
      },
    })
  /** What the loader of a tenant's plugin puts: an item in the scope of that tenant. */
  const tenantPuts = (name: string, key: string, item: object, tenant: string) =>
    root.plugin({
      name,
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by => [
          {
            point: DRB_RESOURCES_POINT,
            key,
            id: '',
            scope: scopeOf(tenant),
            rank: 0,
            digest: `${key}@${by.fiber}`,
            item,
          },
        ])
      },
    })
  return { root, registering, tenantPuts, kinds: resourcesOn(root.dynamis, scopeOf) }
}

function keysOn(root: Context): string[] {
  const read = list(root.dynamis.registry(), DRB_RESOURCES_POINT, null, [])
  if (read.kind !== 'read') throw new Error(`the resources point is ${read.kind}`)
  return read.items.map(({ entry }) => entry.key).sort()
}

describe('the point drb.resources', () => {
  it('is declared by the service on the server tree, one item per key, its item a kind with six functions', async () => {
    const { root } = await world()
    const declared = list<Contract>(root.dynamis.registry(), CATALOG, null, [])
    if (declared.kind !== 'read') throw new Error('the catalog is not read')
    const point = declared.items.find(({ entry }) => entry.key === DRB_RESOURCES_POINT)
    expect(point?.entry.item).toMatchObject({ tree: 'server', arity: 'keyed-one', version: 1 })
    expect(point?.entry.item.item).toEqual({
      kind: 'effect',
      fields: {
        title: 'string',
        reference: 'string',
        resolve: 'function',
        availability: 'function',
        operations: 'function',
        changes: 'function',
        contributes: 'function',
        settle: 'function',
      },
      shape: expect.objectContaining({ kind: 'object' }),
    })
    expect(point?.entry.item.trial, 'an author reads how to try one').toMatch(/\S/u)
    expect(keysOn(root)).toEqual([])
  })

  it('a kind registered is there for every tenant while its registrant is, and absent once the registrant unloads', async () => {
    const { root, registering, kinds } = await world()
    const workspace = kind('Workspace')
    const fiber = registering('workspace-row', 'workspace', workspace)
    await fiber.await()
    expect(keysOn(root)).toEqual(['workspace'])
    expect(kinds.lookup('workspace', T1)).toEqual({ kind: 'registered', resource: workspace })
    expect(kinds.lookup('workspace', T2)).toEqual({ kind: 'registered', resource: workspace })
    expect(root.get(drbResourcesKey)?.lookup('workspace', T1)).toEqual({
      kind: 'registered',
      resource: workspace,
    })
    expect(kinds.list(T1)).toEqual([{ name: 'workspace', resource: workspace }])
    await fiber.dispose()
    expect(keysOn(root)).toEqual([])
    expect(kinds.lookup('workspace', T1)).toEqual({ kind: 'absent' })
    expect(kinds.list(T1)).toEqual([])
  })

  it('refuses a name that is not <domain> or <domain>.<kind>: the registrant fails and nothing is put', async () => {
    const { root, registering } = await world()
    for (const [index, name] of ['Workspace', 'a.b.c', ''].entries())
      await expect(registering(`bad-${String(index)}`, name, kind('x')).await()).rejects.toThrow(
        /is no name of a resource kind/,
      )
    expect(keysOn(root)).toEqual([])
  })

  it('refuses something that is not a kind: no title, no way to write a member, or a function missing', async () => {
    const { root, registering } = await world()
    const { settle: _settle, ...noSettle } = kind('x')
    await expect(registering('no-settle', 'notes', noSettle).await()).rejects.toThrow(
      'not a resource kind: settle is no function',
    )
    await expect(
      registering('no-title', 'notes', { ...kind('x'), title: 3 }).await(),
    ).rejects.toThrow('not a resource kind: title is no text')
    await expect(
      registering('no-reference', 'notes', { ...kind('x'), reference: '' }).await(),
    ).rejects.toThrow('not a resource kind: reference is no text')
    await expect(
      registering('directory-no', 'notes', { ...kind('x'), directory: 'no' }).await(),
    ).rejects.toThrow('not a resource kind: directory is true or left out')
    expect(() => putResourceKind(new Context(), 'notes', null as never)).toThrow(
      'not a resource kind: no object',
    )
    expect(keysOn(root)).toEqual([])
  })

  it('a key with two kinds of different content is absent; once one leaves, the other answers', async () => {
    const { registering, kinds } = await world()
    const first = kind('First')
    const second = kind('Second')
    const one = registering('one', 'notes.board', first)
    await one.await()
    await registering('two', 'notes.board', second).await()
    expect(kinds.lookup('notes.board', T1)).toEqual({ kind: 'absent' })
    await one.dispose()
    expect(kinds.lookup('notes.board', T1)).toEqual({ kind: 'registered', resource: second })
  })

  it('a kind a tenant put is there for that tenant only, and only if it holds', async () => {
    const { tenantPuts, kinds } = await world()
    const notes = kind('Notes')
    await tenantPuts('plugin notes', 'notes', notes, T1).await()
    const { resolve: _resolve, ...broken } = kind('Broken')
    await tenantPuts('plugin broken', 'broken', broken, T1).await()
    expect(kinds.lookup('notes', T1)).toEqual({ kind: 'registered', resource: notes })
    expect(kinds.lookup('notes', T2)).toEqual({ kind: 'absent' })
    expect(kinds.lookup('broken', T1)).toEqual({ kind: 'absent' })
  })

  it('a kind a tenant put gives no directories: the form has no word for it, and one that says so is absent', async () => {
    const { root, tenantPuts, registering, kinds } = await world()
    const declared = list<Contract>(root.dynamis.registry(), CATALOG, null, [])
    if (declared.kind !== 'read') throw new Error('the catalog is not read')
    const point = declared.items.find(({ entry }) => entry.key === DRB_RESOURCES_POINT)?.entry.item
    expect(JSON.stringify(point?.item)).not.toContain('"directory"')
    const gives = { ...kind('Folders'), directory: true as const }
    await tenantPuts('plugin folders', 'folders', gives, T1).await()
    await registering('official', 'workspace', gives).await()
    expect(kinds.lookup('folders', T1)).toEqual({ kind: 'absent' })
    expect(kinds.list(T1)).toEqual([{ name: 'workspace', resource: gives }])
  })
})
