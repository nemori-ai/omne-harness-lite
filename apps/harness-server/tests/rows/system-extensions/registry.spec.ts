import { Context } from '@deepseek-ai/cordis'
import type { EnabledExtension, ExtensionInput } from '@omne-harness/agent-contract'
import { list } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { holdListing } from '../../../src/entry/official-listing.ts'
import {
  SYSTEM_EXTENSIONS_KEY,
  SYSTEM_EXTENSIONS_POINT,
  systemExtensionsOf,
  systemExtensionsRow,
  type SystemExtensionProvider,
  type SystemExtensionsRegistry,
} from '../../../src/rows/system-extensions/index.ts'

const member = (name: string) =>
  ({
    declaration: { name, position: 'before_terminal' },
    implementation: { owner: 'o', name, revision: '1', digest: 'd' },
  }) as unknown as EnabledExtension
const TENANT = 'tenant' as unknown as TenantId
const INPUT = { execution: 'e' } as unknown as ExtensionInput

function provider(name: string, ...members: readonly EnabledExtension[]) {
  const calls: unknown[] = []
  const contributed: SystemExtensionProvider = {
    name,
    members,
    async invoke(access, own, input) {
      calls.push({ access, own, input })
      return { kind: 'observed' } as never
    },
  }
  return { contributed, calls }
}

const contributor = (name: string, contributed: SystemExtensionProvider) => ({
  name,
  inject: [SYSTEM_EXTENSIONS_KEY],
  apply: (ctx: Context) =>
    (ctx.get(SYSTEM_EXTENSIONS_KEY) as SystemExtensionsRegistry).contribute(contributed),
})

async function registryOf(
  declared: readonly string[],
  last: readonly string[] = [],
  official: readonly string[] = [],
) {
  const root = new Context()
  holdListing(root, {
    keysAt: point => (point === SYSTEM_EXTENSIONS_POINT ? official : []),
    supplies: () => false,
  })
  await root.plugin(DynamisService)
  await root.plugin(systemExtensionsRow, { declared, last })
  const registry = root.get(SYSTEM_EXTENSIONS_KEY) as SystemExtensionsRegistry
  return { root, registry }
}

describe('the registry of the trusted system extensions', () => {
  it('gives the members in the order the release declares them, whatever order they were contributed in', async () => {
    const { registry } = await registryOf(['first', 'second'])
    const [a, b, c] = [member('a'), member('b'), member('c')]
    registry.contribute(provider('second', c).contributed)
    registry.contribute(provider('first', a, b).contributed)
    expect(registry.members()).toEqual({ ok: [a, b, c] })
  })

  it('asks what the official Plugins bring after what is declared and before what is to be last', async () => {
    const { registry } = await registryOf(['first'], ['last'], ['of a plugin'])
    const [a, b, c] = [member('a'), member('b'), member('c')]
    registry.contribute(provider('last', c).contributed)
    registry.contribute(provider('of a plugin', b).contributed)
    registry.contribute(provider('first', a).contributed)
    expect(registry.members()).toEqual({ ok: [a, b, c] })
  })

  it('answers that a declared contribution is away, never that it has no member', async () => {
    const { registry } = await registryOf(['first', 'second'])
    expect(registry.members()).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'the system extensions of first are away' },
    })
    registry.contribute(provider('first', member('a')).contributed)
    expect(registry.members()).toMatchObject({
      failure: { diagnostic: 'the system extensions of second are away' },
    })
  })

  it('leaves a contribution nobody declared out of what it gives', async () => {
    const { registry } = await registryOf([])
    registry.contribute(provider('stray', member('a')).contributed)
    expect(registry.members()).toEqual({ ok: [] })
  })

  it('lets a contribution go with the scope of its caller', async () => {
    const { root } = await registryOf(['first'])
    const a = member('a')
    const fiber = await root.plugin(contributor('contributor', provider('first', a).contributed))
    const registry = root.get(SYSTEM_EXTENSIONS_KEY) as SystemExtensionsRegistry
    expect(registry.members()).toEqual({ ok: [a] })
    await fiber.dispose()
    expect(registry.members()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(registry.find(a)).toBeUndefined()
  })

  it('holds two contributions of one name and runs neither, whatever came first; withdrawing one, the other counts', async () => {
    const { root, registry } = await registryOf(['first'])
    const [a, b] = [member('a'), member('b')]
    const one = await root.plugin(contributor('one', provider('first', a).contributed))
    await root.plugin(contributor('two', provider('first', b).contributed))
    expect(registry.members()).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'systemExtensions',
        diagnostic: 'the system extensions of first are contributed twice',
      },
    })
    expect([registry.find(a), registry.find(b)]).toEqual([undefined, undefined])
    await one.dispose()
    expect(registry.members()).toEqual({ ok: [b] })
  })

  it('is closed: a contribution a tenant puts is not read', async () => {
    const { root, registry } = await registryOf(['first'])
    const a = member('a')
    await root.plugin({
      name: 'plugin of t1',
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by => [
          {
            point: SYSTEM_EXTENSIONS_POINT,
            key: 'first',
            id: '',
            scope: ['tenant', 't1'],
            rank: 0,
            digest: `first@${by.fiber}`,
            item: provider('first', a).contributed,
          },
        ])
      },
    })
    expect(registry.members()).toMatchObject({
      failure: { diagnostic: 'the system extensions of first are away' },
    })
    expect(registry.find(a)).toBeUndefined()
    const asTenant = list(root.dynamis.registry(), SYSTEM_EXTENSIONS_POINT, null, ['tenant', 't1'])
    const reasons = asTenant.kind === 'read' ? asTenant.filtered.map(out => out.reason) : asTenant
    expect(reasons).toEqual(['closed'])
  })
})

describe('the system source the Agent host reads', () => {
  it('has no member where the release mounts no registry, and resolves none', async () => {
    const source = systemExtensionsOf(new Context())
    expect(await source.read({} as never)).toEqual({ ok: [] })
    const passage = member('a')
    const resolved = await source.resolve({ passage, principal: 'p', tenant: TENANT } as never)
    expect(resolved).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('reads the registry at each read, and runs a member through the contribution that holds exactly it', async () => {
    const { root, registry } = await registryOf(['first'])
    const source = systemExtensionsOf(root)
    expect(await source.read({} as never)).toMatchObject({ failure: { kind: 'unavailable' } })
    const a = member('a')
    const first = provider('first', a)
    registry.contribute(first.contributed)
    expect(await source.read({} as never)).toEqual({ ok: [a] })
    const resolved = await source.resolve({ passage: a, principal: 'p', tenant: TENANT } as never)
    if (!('ok' in resolved)) throw new Error('not resolved')
    expect(resolved.ok.implementation).toEqual(a.implementation)
    const ran = await resolved.ok.invoke(INPUT, new AbortController().signal, 'first' as never)
    expect(ran).toEqual({ kind: 'observed' })
    expect(first.calls).toEqual([
      { access: { principal: 'p', tenant: TENANT }, own: a, input: INPUT },
    ])
    const other = { ...a, implementation: { ...a.implementation, digest: 'another' } }
    const stranger = await source.resolve({
      passage: other,
      principal: 'p',
      tenant: TENANT,
    } as never)
    expect(stranger).toMatchObject({ failure: { diagnostic: 'no system extension is a' } })
  })
})

describe("the system source at a loop's points", () => {
  it('gives a member placed at a loop point at that point alone, and never at Agent points', async () => {
    const { root, registry } = await registryOf(['first'])
    const source = systemExtensionsOf(root)
    const atAgent = member('a')
    const atPoint = {
      ...member('b'),
      declaration: { name: 'b', position: 'default.after_compaction' },
    } as unknown as EnabledExtension
    registry.contribute(provider('first', atAgent, atPoint).contributed)
    expect(await source.read({} as never)).toEqual({ ok: [atAgent] })
    const read = (point: string) => source.readPoint({ point } as never)
    expect(await read('default.after_compaction')).toEqual({ ok: [atPoint] })
    expect(await read('default.before_compaction')).toEqual({ ok: [] })
  })
})
