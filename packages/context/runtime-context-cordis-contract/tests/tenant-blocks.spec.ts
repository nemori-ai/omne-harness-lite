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
import { standingOf } from '@omne-harness/dynamis'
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

/** What the loader of a tenant's plugin puts: an item in the scope of that tenant. */
function tenantPutsItem(name: string, key: string, item: unknown, tenant: string, id = '') {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point: TENANT_BLOCKS_POINT,
          key,
          id,
          scope: scopeOf(tenant),
          rank: 0,
          digest: `${key}@${by.fiber}`,
          item,
        },
      ])
    },
  }
}

const tenantPuts = (name: string, declared: StaticBlock, tenant: string) =>
  tenantPutsItem(name, declared.declaration.key, { kind: 'block', block: declared }, tenant)

/** The member to copy of the point, made as the loader makes a code member: its export called once. */
async function copied(root: Context): Promise<{ key: string; item: unknown }> {
  const standing = standingOf(root.dynamis.registry(), TENANT_BLOCKS_POINT, [])
  const [first = '{}', , ...file] = (
    standing.kind === 'declared' ? (standing.contract.example ?? '') : ''
  ).split('\n')
  const member = JSON.parse(first) as { key: string; export: string }
  const code = `data:text/javascript,${encodeURIComponent(file.join('\n'))}`
  const module = (await import(/* @vite-ignore */ code)) as Record<
    string,
    (host: object) => unknown
  >
  return { key: member.key, item: module[member.export]?.({ ports: {} }) }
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

  it("a tenant's item the holder could not register is left out, and its other items stay; the member to copy counts", async () => {
    const root = await tree()
    const { declaration, supply } = block('notes.recent')
    const as = (over: object) => ({
      kind: 'block',
      block: { declaration: { ...declaration, ...over }, supply },
    })
    await root.plugin(
      tenantPutsItem(
        'model',
        'notes.model',
        as({ key: 'notes.model', consumers: ['model'] }),
        't1',
      ),
    )
    await root.plugin(
      tenantPutsItem(
        'stable',
        'notes.stable',
        as({ key: 'notes.stable', volatility: 'stable' }),
        't1',
      ),
    )
    await root.plugin(tenantPutsItem('posing', 'notes.posing', as({}), 't1'))
    await root.plugin(
      tenantPutsItem('no schema', 'notes.bare', as({ key: 'notes.bare', schema: {} }), 't1'),
    )
    await root.plugin(tenantPutsItem('data', 'notes.data', { kind: 'block', block: 3 }, 't1'))
    await root.plugin(
      tenantPutsItem(
        'need',
        'notes.recent',
        { kind: 'need', binding: { key: 'notes.recent', need: {} } },
        't1',
        'need:x',
      ),
    )
    await root.plugin(tenantPuts('plugin notes', block('notes.recent'), 't1'))
    expect(keys(root, T1)).toEqual(['notes.recent'])
    expect(root.runtimeContextTenantBlocks.current(T1).needs).toEqual([])
    const { key, item } = await copied(root)
    await root.plugin(tenantPutsItem('copy', key, item, 't1'))
    expect([key, ...keys(root, T1)]).toEqual(['notes.count', 'notes.count', 'notes.recent'])
    expect(keys(root, T2)).toEqual([])
  })

  it("a tenant's need stays only when its binding holds against the block it binds", async () => {
    const root = await tree()
    const owned = block('notes.recent')
    await root.plugin(tenantPuts('plugin notes', owned, 't1'))
    const { schema } = owned.declaration
    const bound = (name: string, over: object = {}, necessity = 'optional') => {
      const wanted = { name, shape: schema, consumer: 'coordinator', purpose: 'a test', necessity }
      const binding = { need: wanted, key: 'notes.recent', ...over }
      return root.plugin(
        tenantPutsItem(name, 'notes.recent', { kind: 'need', binding }, 't1', `need:${name}`),
      )
    }
    const translate = (value: unknown) => value
    await bound('same')
    await bound('required', {}, 'required')
    await bound('other-shape', { need: { ...need('x', 'notes.recent').need, name: 'other-shape' } })
    await bound('translated', { translate, integrator: 'coordinator' })
    await bound('stranger', { translate, integrator: 'tool' })
    const held = root.runtimeContextTenantBlocks.current(T1).needs.map(each => each.need.name)
    expect(held.toSorted()).toEqual(['same', 'translated'])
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
