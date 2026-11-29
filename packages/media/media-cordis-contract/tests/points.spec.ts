import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { deployment, list } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { holdEngine, type ByteStore, type ConverterEngine } from '@omne-harness/media-contract'
import {
  createMemoryByteStore,
  createMemoryMedium,
  createScriptedEngine,
} from '@omne-harness/media-contract/testing'
import {
  MEDIA_ENGINES_POINT,
  MEDIA_STORES_POINT,
  mediaEnginesKey,
  mediaEnginesPlugin,
  mediaStoresKey,
  mediaStoresPlugin,
} from '@omne-harness/media-cordis-contract/cordis'

const T1 = 't1' as never
const T2 = 't2' as never
const scopeOf = (tenant: unknown) => ['tenant', String(tenant)]
const NAME = 'voice.one'
const engineNamed = (name = NAME): ConverterEngine =>
  createScriptedEngine(async () => ({ kind: 'inconvertible' }), { name }).engine
const storeNamed = (name: string): ByteStore => createMemoryByteStore(createMemoryMedium(), name)
const settled = async (work: Promise<unknown>): Promise<boolean> => {
  let done = false
  void work.then(() => (done = true))
  await new Promise(resolve => setImmediate(resolve))
  return done
}

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(mediaStoresPlugin)
  await root.plugin(mediaEnginesPlugin, { scopeOf })
  return root
}

function engineOf(name: string, engine: ConverterEngine) {
  return {
    name,
    inject: [mediaEnginesKey],
    apply: (ctx: Context) => void ctx.mediaEngines.register(engine),
  }
}

function storeOf(name: string, store: ByteStore) {
  return {
    name,
    inject: [mediaStoresKey],
    apply: (ctx: Context) => ctx.mediaStores.register(store),
  }
}

/** What the loader of a tenant's plugin puts: an item in the scope of that tenant. */
function tenantPuts(name: string, point: string, key: string, item: object, tenant: string) {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point,
          key,
          id: '',
          scope: scopeOf(tenant),
          rank: 0,
          digest: `${key}@${by.fiber}#${by.generation}`,
          item,
        },
      ])
    },
  }
}

describe('the point media.engines, open', () => {
  it('lends an engine of the deployment to every tenant while its plugin is loaded, and none once it unloads', async () => {
    const root = await tree()
    const engine = engineNamed()
    expect(root.mediaEngines.borrow(NAME, T1)).toBeNull()
    const fiber = await root.plugin(engineOf('voice', engine))
    const leases = [T1, T2].map(tenant => root.mediaEngines.borrow(NAME, tenant)!)
    expect(leases.map(lease => lease.engine)).toEqual([engine, engine])
    for (const lease of leases) lease.release()
    await fiber.dispose()
    expect(root.mediaEngines.borrow(NAME, T1)).toBeNull()
  })

  it("lends a tenant's engine to that tenant only", async () => {
    const root = await tree()
    const engine = engineNamed()
    await root.plugin(tenantPuts('plugin', MEDIA_ENGINES_POINT, NAME, holdEngine(engine), 't1'))
    expect(root.mediaEngines.borrow(NAME, T1)?.engine).toBe(engine)
    expect(root.mediaEngines.borrow(NAME, T2)).toBeNull()
  })

  it("locks an engine of the deployment: a tenant's engine of that name does not take its place", async () => {
    const root = await tree()
    const official = engineNamed()
    await root.plugin(engineOf('voice', official))
    const own = holdEngine(engineNamed())
    await root.plugin(tenantPuts('plugin', MEDIA_ENGINES_POINT, NAME, own, 't1'))
    expect(root.mediaEngines.borrow(NAME, T1)?.engine).toBe(official)
  })

  it('lends none for a name with two engines in one layer, and the other at once when one is withdrawn', async () => {
    const root = await tree()
    const [first, second] = [engineNamed(), engineNamed()]
    const one = await root.plugin(engineOf('first', first))
    const lease = root.mediaEngines.borrow(NAME, T1)!
    await root.plugin(engineOf('second', second))
    expect(root.mediaEngines.borrow(NAME, T1)).toBeNull()
    const gone = one.dispose()
    expect(await settled(gone)).toBe(false)
    expect(root.mediaEngines.borrow(NAME, T1)?.engine).toBe(second)
    lease.release()

    const mine = await root.plugin(
      tenantPuts('a', MEDIA_ENGINES_POINT, 'doc.read', holdEngine(engineNamed('doc.read')), 't2'),
    )
    const kept = engineNamed('doc.read')
    await root.plugin(tenantPuts('b', MEDIA_ENGINES_POINT, 'doc.read', holdEngine(kept), 't2'))
    expect(root.mediaEngines.borrow('doc.read', T2)).toBeNull()
    await mine.dispose()
    expect(root.mediaEngines.borrow('doc.read', T2)?.engine).toBe(kept)
  })

  it('withdrawn by the receipt, lends no more, tells its leases, and settles when they are all back', async () => {
    const root = await tree()
    let receipt: unknown
    await root.plugin({
      name: 'voice',
      inject: [mediaEnginesKey],
      apply: (ctx: Context) => {
        receipt = ctx.mediaEngines.register(engineNamed())
      },
    })
    expect(Object.keys(receipt as object)).toEqual(['release'])
    const lease = root.mediaEngines.borrow(NAME, T1)!
    const gone = (receipt as { release(): Promise<void> }).release()
    expect(root.mediaEngines.borrow(NAME, T1)).toBeNull()
    expect(lease.withdrawn.aborted).toBe(true)
    expect(await settled(gone)).toBe(false)
    lease.release()
    expect(await settled(gone)).toBe(true)
  })

  it('withdrawn with its plugin, the unloading waits for the leases out', async () => {
    const root = await tree()
    const fiber = await root.plugin(engineOf('voice', engineNamed()))
    const lease = root.mediaEngines.borrow(NAME, T1)!
    const gone = fiber.dispose()
    expect(await settled(gone)).toBe(false)
    expect([lease.withdrawn.aborted, root.mediaEngines.borrow(NAME, T1)]).toEqual([true, null])
    lease.release()
    expect(await settled(gone)).toBe(true)
  })

  it('refuses an engine whose declaration does not hold: its contributor fails and nothing is put', async () => {
    const root = await tree()
    await expect(root.plugin(engineOf('bad', engineNamed('No Name')))).rejects.toThrow(
      'a converter engine is refused: the name "No Name" is not an engine name',
    )
    expect(root.mediaEngines.borrow('No Name', T1)).toBeNull()
  })

  it('takes every engine with the service when it goes away', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const service = await root.plugin(mediaEnginesPlugin, { scopeOf })
    await root.plugin(engineOf('voice', engineNamed()))
    await service.dispose()
    expect(root.get(mediaEnginesKey)).toBeUndefined()
    const placed = root.dynamis.registry().placed.filter(each => each.point === MEDIA_ENGINES_POINT)
    expect(placed).toEqual([])
  })
})

describe('the point media.stores, closed', () => {
  it('holds a store of the deployment while its plugin is loaded', async () => {
    const root = await tree()
    const store = storeNamed('local')
    const fiber = await root.plugin(storeOf('local', store))
    expect(root.mediaStores.current()).toEqual([store])
    await fiber.dispose()
    expect(root.mediaStores.current()).toEqual([])
  })

  it("reads no tenant's store: the point is closed to all but the deployment", async () => {
    const root = await tree()
    await root.plugin(tenantPuts('plugin', MEDIA_STORES_POINT, 'own', storeNamed('own'), 't1'))
    expect(root.mediaStores.current()).toEqual([])
    const read = list(root.dynamis.registry(), MEDIA_STORES_POINT, null, scopeOf('t1'))
    expect(
      read.kind === 'read' ? read.filtered.map(out => [out.reason, out.detail]) : read,
    ).toEqual([
      [
        'closed',
        'one-per-process: A byte store is one for the whole process and keeps the bytes of every tenant.',
      ],
    ])
  })

  it('has no store of a name two stores have, and the other once one is withdrawn', async () => {
    const root = await tree()
    const other = storeNamed('other')
    const kept = storeNamed('local')
    const first = await root.plugin(storeOf('first', storeNamed('local')))
    await root.plugin(storeOf('second', kept))
    await root.plugin(storeOf('other', other))
    expect(root.mediaStores.current()).toEqual([other])
    await first.dispose()
    expect(root.mediaStores.current()).toEqual([kept, other])
  })

  it('takes every store with the service when it goes away', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const service = await root.plugin(mediaStoresPlugin)
    await root.plugin(storeOf('local', storeNamed('local')))
    await service.dispose()
    expect(root.get(mediaStoresKey)).toBeUndefined()
    expect(list(root.dynamis.registry(), MEDIA_STORES_POINT, null, deployment).kind).toBe(
      'unavailable',
    )
    const placed = root.dynamis.registry().placed.filter(each => each.point === MEDIA_STORES_POINT)
    expect(placed).toEqual([])
  })
})
