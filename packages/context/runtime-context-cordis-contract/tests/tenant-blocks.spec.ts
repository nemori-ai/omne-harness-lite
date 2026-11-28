import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type {
  ContextBlockKey,
  NeedBinding,
  StaticBlock,
  StaticContribution,
} from '@omne-harness/runtime-context-contract'
import {
  runtimeContextTenantBlocksKey,
  runtimeContextTenantBlocksPlugin,
  TENANT_BLOCKS_POINT,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'

function block(key: string, required = true): StaticBlock {
  return {
    declaration: {
      key: key as ContextBlockKey,
      kind: 'supplied',
      schema: { '~standard': { version: 1, vendor: 'tests', validate: value => ({ value }) } },
      consumers: ['coordinator'],
      required,
      disclosure: 'plain',
      carriesPrevious: false,
      volatility: 'per-read',
      recovery: 'reread',
    },
    supply: async () => ({ kind: 'none' }),
  }
}

function contributing(name: string, contribution: StaticContribution) {
  return {
    name,
    inject: [runtimeContextTenantBlocksKey],
    apply(ctx: Context) {
      ctx.runtimeContextTenantBlocks.register(contribution)
    },
  }
}

const contributor = (name: string, declared: StaticBlock) =>
  contributing(name, { blocks: [declared] })

function need(name: string, key: string): NeedBinding {
  const shape = block(key).declaration.schema
  return {
    need: { name, shape, consumer: 'coordinator', purpose: 'a test', necessity: 'optional' },
    key: key as ContextBlockKey,
  }
}

const T1 = 't1' as never
const T2 = 't2' as never
const scopeOf = (tenant: unknown) => ['tenant', String(tenant)]

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(runtimeContextTenantBlocksPlugin, { scopeOf })
  return root
}

const keys = (root: Context, tenant = T1) =>
  root.runtimeContextTenantBlocks.current(tenant).blocks.map(item => item.declaration.key)

/** What the loader of a tenant's plugin puts: a block in the scope of that tenant. */
function tenantPuts(name: string, declared: StaticBlock, tenant: string) {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point: TENANT_BLOCKS_POINT,
          key: declared.declaration.key,
          id: '',
          scope: scopeOf(tenant),
          rank: 0,
          digest: `${declared.declaration.key}@${by.fiber}`,
          item: { kind: 'block', block: declared },
        },
      ])
    },
  }
}

describe('the registration point runtime-context.tenant-blocks (IC-13)', () => {
  it('a contribution is there while its plugin is loaded and gone when it unloads', async () => {
    const root = await tree()
    expect(keys(root)).toEqual([])
    const fiber = await root.plugin(contributor('owner', block('test.budget')))
    expect(keys(root)).toEqual(['test.budget'])
    await fiber.dispose()
    expect(keys(root)).toEqual([])
  })

  it('the withdrawal of one contributor leaves the contribution of another', async () => {
    const root = await tree()
    const first = await root.plugin(contributor('first', block('test.budget')))
    await root.plugin(contributor('second', block('test.other')))
    await first.dispose()
    expect(keys(root)).toEqual(['test.other'])
  })

  it('two declarations of a block key that differ leave it out, with its bindings; withdrawing one, the other stands', async () => {
    const root = await tree()
    const first = await root.plugin(contributor('first', block('test.budget')))
    await root.plugin(contributor('second', block('test.budget', false)))
    await root.plugin(contributing('reader', { needs: [need('budget-of-intake', 'test.budget')] }))
    expect(root.runtimeContextTenantBlocks.current(T1)).toEqual({ blocks: [], needs: [] })
    await first.dispose()
    expect(root.runtimeContextTenantBlocks.current(T1).blocks).toMatchObject([
      { declaration: { required: false } },
    ])
  })

  it("a tenant's block is in that tenant's scope only; one of the deployment is locked against it", async () => {
    const root = await tree()
    await root.plugin(tenantPuts('plugin notes', block('notes.recent'), 't1'))
    expect(keys(root, T1)).toEqual(['notes.recent'])
    expect(keys(root, T2)).toEqual([])
    await root.plugin(contributor('owner', block('test.budget')))
    await root.plugin(tenantPuts('plugin budget', block('test.budget', false), 't1'))
    expect(root.runtimeContextTenantBlocks.current(T1).blocks).toMatchObject([
      { declaration: { key: 'notes.recent' } },
      { declaration: { key: 'test.budget', required: true } },
    ])
  })

  it('the same declaration of a block key again is accepted and stays while one contributor stays', async () => {
    const root = await tree()
    const first = await root.plugin(contributor('first', block('test.budget')))
    await root.plugin(contributor('second', block('test.budget')))
    await first.dispose()
    expect(keys(root)).toEqual(['test.budget'])
  })

  it('a reader contributes its need bindings; they leave with the reader and the block stays', async () => {
    const root = await tree()
    await root.plugin(contributor('owner', block('test.budget')))
    const wanted = need('budget-of-intake', 'test.budget')
    const reader = await root.plugin(contributing('reader', { needs: [wanted] }))
    expect(root.runtimeContextTenantBlocks.current(T1)).toMatchObject({ needs: [wanted] })
    await reader.dispose()
    expect(root.runtimeContextTenantBlocks.current(T1).needs).toEqual([])
    expect(keys(root)).toEqual(['test.budget'])
  })

  it('does not follow a contribution that its owner changes afterwards', async () => {
    const root = await tree()
    const contribution = { blocks: [block('test.budget')] }
    await root.plugin(contributing('owner', contribution))
    contribution.blocks = []
    expect(keys(root)).toEqual(['test.budget'])
  })

  it('the service going away takes every contribution with it', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const service = await root.plugin(runtimeContextTenantBlocksPlugin, { scopeOf })
    await root.plugin(contributor('owner', block('test.budget')))
    await service.dispose()
    expect(root.get(runtimeContextTenantBlocksKey)).toBeUndefined()
  })
})
