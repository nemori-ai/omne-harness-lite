import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { list, standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { BuiltinExtension } from '@omne-harness/loop-extension-contract'
import {
  LOOP_EXTENSION_BUILTINS_POINT,
  loopExtensionBuiltinsKey,
  loopExtensionBuiltinsPlugin,
} from '@omne-harness/loop-extension-cordis-contract/cordis'

const T1 = 't1' as never
const T2 = 't2' as never
const scopeOf = (tenant: unknown) => ['tenant', String(tenant)]
const builtin = (): BuiltinExtension => async () => ({ kind: 'notStartedUnavailable' })

function registering(name: string, key: string, invoke: BuiltinExtension) {
  return {
    name,
    inject: [loopExtensionBuiltinsKey],
    apply(ctx: Context) {
      ctx.loopExtensionBuiltins.register(key, invoke)
    },
  }
}

/** What the loader of a tenant's plugin puts: an implementation in the scope of that tenant. */
function tenantPuts(name: string, key: string, invoke: BuiltinExtension, tenant: string) {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point: LOOP_EXTENSION_BUILTINS_POINT,
          key,
          id: '',
          scope: scopeOf(tenant),
          rank: 0,
          digest: `${key}@${by.fiber}`,
          item: { name: key, invoke },
        },
      ])
    },
  }
}

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(loopExtensionBuiltinsPlugin, { scopeOf })
  return root
}

describe('the point loop-extension.builtins', () => {
  it('is declared on the server tree, one implementation per builtin name, open to every scope', async () => {
    const root = await tree()
    const standing = standingOf(root.dynamis.registry(), LOOP_EXTENSION_BUILTINS_POINT, [])
    expect(standing).toMatchObject({
      kind: 'declared',
      contract: {
        title: 'Loop 拓展件的内建实现',
        tree: 'server',
        arity: 'keyed-one',
        resolve: 'conflict',
        item: { kind: 'effect', fields: { name: 'string', invoke: 'function' } },
      },
    })
    expect(standing.kind === 'declared' && standing.contract.scopes).toBeUndefined()
  })

  it('an implementation is there, with who placed it, while its plugin is loaded and gone when it unloads', async () => {
    const root = await tree()
    const invoke = builtin()
    expect(root.loopExtensionBuiltins.lookup('probe', T1)).toEqual({ kind: 'absent' })
    const fiber = await root.plugin(registering('probe', 'probe', invoke))
    expect(root.loopExtensionBuiltins.lookup('probe', T1)).toEqual({
      kind: 'registered',
      invoke,
      placedBy: 'probe',
    })
    await fiber.dispose()
    expect(root.loopExtensionBuiltins.lookup('probe', T1)).toEqual({ kind: 'absent' })
  })

  it("a tenant's implementation is that tenant's alone; one of the deployment is locked against it", async () => {
    const root = await tree()
    const mine = builtin()
    await root.plugin(tenantPuts('plugin notes', 'notes', mine, 't1'))
    expect(root.loopExtensionBuiltins.lookup('notes', T1)).toEqual({
      kind: 'registered',
      invoke: mine,
      placedBy: 'plugin notes',
    })
    expect(root.loopExtensionBuiltins.lookup('notes', T2)).toEqual({ kind: 'absent' })
    const official = builtin()
    await root.plugin(registering('probe', 'probe', official))
    await root.plugin(tenantPuts('plugin probe', 'probe', builtin(), 't1'))
    expect(root.loopExtensionBuiltins.lookup('probe', T1)).toEqual({
      kind: 'registered',
      invoke: official,
      placedBy: 'probe',
    })
  })

  it('two implementations of one name in the deployment conflict, whoever came first; withdrawing one, the other stands', async () => {
    const root = await tree()
    const first = await root.plugin(registering('first', 'probe', builtin()))
    const second = builtin()
    await root.plugin(registering('second', 'probe', second))
    expect(root.loopExtensionBuiltins.lookup('probe', T1)).toEqual({ kind: 'conflict' })
    await first.dispose()
    expect(root.loopExtensionBuiltins.lookup('probe', T1)).toEqual({
      kind: 'registered',
      invoke: second,
      placedBy: 'second',
    })
  })

  it('two implementations of one name in a tenant conflict for it and no one else; withdrawing one, the other stands', async () => {
    const root = await tree()
    const one = await root.plugin(tenantPuts('one', 'notes', builtin(), 't1'))
    const two = builtin()
    await root.plugin(tenantPuts('two', 'notes', two, 't1'))
    expect(root.loopExtensionBuiltins.lookup('notes', T1)).toEqual({ kind: 'conflict' })
    expect(root.loopExtensionBuiltins.lookup('notes', T2)).toEqual({ kind: 'absent' })
    await one.dispose()
    expect(root.loopExtensionBuiltins.lookup('notes', T1)).toEqual({
      kind: 'registered',
      invoke: two,
      placedBy: 'two',
    })
  })

  it('the service going away takes the point and every implementation with it', async () => {
    const root = new Context()
    await root.plugin(DynamisService)
    const service = await root.plugin(loopExtensionBuiltinsPlugin, { scopeOf })
    await root.plugin(registering('probe', 'probe', builtin()))
    await service.dispose()
    expect(root.get(loopExtensionBuiltinsKey)).toBeUndefined()
    const registry = root.dynamis.registry()
    expect(registry.placed.filter(entry => entry.key === 'probe')).toEqual([])
    expect(list(registry, LOOP_EXTENSION_BUILTINS_POINT, 'probe', [])).toMatchObject({
      kind: 'unavailable',
      reason: 'undeclared',
    })
  })
})
