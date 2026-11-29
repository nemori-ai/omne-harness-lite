import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { list } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { UsageSource } from '@omne-harness/usage-contract'
import {
  USAGE_SOURCES_POINT,
  UsageSourcesService,
  usageSourcesKey,
} from '@omne-harness/usage-cordis-contract/cordis'

const named = (name: string): UsageSource<unknown> => ({
  name,
  limits: { page: 1, works: 1 },
  list: () => Promise.resolve({ ok: { entries: [], undated: 0, next: null } }),
})

function contributor(name: string, ...sources: UsageSource<unknown>[]) {
  return {
    name,
    inject: [usageSourcesKey],
    apply(ctx: Context) {
      for (const source of sources) ctx.usageSources.register(source)
    },
  }
}

/** What the loader of a tenant's plugin puts: an item in the scope of that tenant. */
function tenantPuts(source: UsageSource<unknown>, tenant: string) {
  return {
    name: `plugin of ${tenant}`,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point: USAGE_SOURCES_POINT,
          key: source.name,
          id: '',
          scope: ['tenant', tenant],
          rank: 0,
          digest: `${source.name}@${by.fiber}`,
          item: source,
        },
      ])
    },
  }
}

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  const service = await root.plugin(UsageSourcesService)
  return { root, service }
}

describe('the registration point usage.sources', () => {
  it('a source is there while its plugin is loaded and gone when it unloads', async () => {
    const { root } = await tree()
    const model = named('model')
    const fiber = await root.plugin(contributor('model', model))
    expect(root.usageSources.current()).toEqual({ kind: 'read', sources: [model] })
    await fiber.dispose()
    expect(root.usageSources.current()).toEqual({ kind: 'read', sources: [] })
  })

  it('is closed: a source a tenant puts is not read', async () => {
    const { root } = await tree()
    await root.plugin(tenantPuts(named('notes'), 't1'))
    expect(root.usageSources.current()).toEqual({ kind: 'read', sources: [] })
    const asTenant = list(root.dynamis.registry(), USAGE_SOURCES_POINT, null, ['tenant', 't1'])
    const reasons = asTenant.kind === 'read' ? asTenant.filtered.map(out => out.reason) : asTenant
    expect([asTenant.kind === 'read' && asTenant.items.length, reasons]).toEqual([0, ['closed']])
  })

  it('two sources of one name are both there and the sources cannot be read; withdrawing one, the other counts', async () => {
    const { root } = await tree()
    const tool = named('tool')
    await root.plugin(contributor('tool', tool))
    const first = named('model')
    const one = await root.plugin(contributor('one', first))
    const second = named('model')
    await root.plugin(contributor('two', second))
    expect(root.usageSources.current()).toEqual({
      kind: 'unreadable',
      what: 'model',
      why: 'two sources share this name',
    })
    await one.dispose()
    expect(root.usageSources.current()).toEqual({ kind: 'read', sources: [second, tool] })
  })

  it('the service going away takes every source with it', async () => {
    const { root, service } = await tree()
    await root.plugin(contributor('model', named('model')))
    await service.dispose()
    expect(root.get(usageSourcesKey)).toBeUndefined()
    const left = root.dynamis.registry().placed.filter(each => each.point === USAGE_SOURCES_POINT)
    expect(left).toEqual([])
  })
})
