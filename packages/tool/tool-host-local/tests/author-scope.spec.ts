/** A binding stands on the scope its source names, as what an official Plugin brings does: it goes with that scope. */
import { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolBindingRegistry } from '@omne-harness/tool-contract/provider'
import type { ToolGenerations } from '@omne-harness/tool-cordis-contract/cordis'
import {
  ToolBindingsService,
  ToolGenerationsService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { createLocalToolGenerations } from '@omne-harness/tool-host-local/author'
import { afterEach, describe, expect, it } from 'vitest'
import { fiberedRegistry, scriptedVerifier } from './binding-values.ts'
import {
  authorAccess,
  authorAuthority,
  authorLoader,
  authorModule,
  construction,
  settings,
  unbox,
} from './author-values.ts'
import { evidence } from './coordinator-values.ts'

type Generations = ToolGenerations<string, unknown, ContentBlock>
type Registry = ToolBindingRegistry<string, unknown, ContentBlock>

const roots: Context[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await root.fiber.dispose()
})

/** A scope of its own, as a plugin that is put in and taken out has. */
async function scopeOf(parent: Context, name: string) {
  let ctx: Context | undefined
  const fiber = parent.plugin({ name, apply: (made: Context) => void (ctx = made) })
  await fiber
  return { ctx: ctx!, leave: () => fiber.dispose() }
}

async function world() {
  const root = new Context()
  roots.push(root)
  const verifier = scriptedVerifier([authorAuthority])
  const source = fiberedRegistry(verifier)
  const { registry } = source
  const away = async () =>
    fail({ kind: 'unavailable' as const, dependency: 'test', diagnostic: 'not used' })
  class Bindings extends ToolBindingsService<string, ContentBlock, unknown> {
    readonly register: ToolBindingsService<string, ContentBlock, unknown>['register'] = function (
      this: Bindings,
      input,
    ) {
      return source.asFiber(String(this.ctx.fiber.uid), () => registry.register(input))
    }
    readonly snapshot = registry.snapshot
    readonly pins = registry.pins
    readonly close = registry.close
    readonly reopen = registry.reopen
    readonly drain = registry.drain
    readonly inspect: ToolBindingsService<string, ContentBlock, unknown>['inspect'] = away
    readonly resolve: ToolBindingsService<string, ContentBlock, unknown>['resolve'] = away
    readonly forget = (): void => undefined
    readonly recover: ToolBindingsService<string, ContentBlock, unknown>['recover'] = away
  }
  await root.plugin(Bindings)
  const asked = { residency: 0 }
  const standing: { scope: Context | undefined; before: () => Promise<void> } = {
    scope: undefined,
    before: async () => undefined,
  }
  /** A host of tools: its generations are the service while it is there. */
  async function host(name: string) {
    let generations: Generations | undefined
    const seat = await scopeOf(root, name)
    generations = createLocalToolGenerations({
      host: seat.ctx,
      registry,
      verifier,
      residency: {
        referencing: async () => {
          asked.residency += 1
          return succeed({ items: [], next: null })
        },
      },
      loaderFor: authorLoader,
      recordRejection: async () => evidence('load-rejected'),
      source: {
        resolve: async authority => {
          await standing.before()
          return succeed({
            module: authorModule(async () => 'done'),
            config: { authority, settings, construction },
            context: {
              access: authorAccess,
              asset: { asset: authority.asset, requiredCapabilities: [] },
              services: {},
            },
            ...(standing.scope === undefined ? {} : { scope: standing.scope }),
          })
        },
      },
    })
    const given = generations
    class Service extends ToolGenerationsService<string, unknown, ContentBlock> {
      readonly ensureLoaded = given.ensureLoaded
      readonly unload = given.unload
      readonly sweep = given.sweep
      readonly loaderFor = given.loaderFor
    }
    await seat.ctx.plugin(Service)
    return { generations, leave: seat.leave }
  }
  return { root, registry, asked, standing, host }
}

const rows = (registry: Registry) => unbox(registry.snapshot({ scope: 'system' }))
const ensure = (generations: Generations) =>
  generations.ensureLoaded({ authority: authorAuthority, access: authorAccess })

describe('a binding on the scope of what brought it', () => {
  it('goes at once with that scope, and nobody is asked who still holds the tool', async () => {
    const { root, registry, asked, standing, host } = await world()
    const { generations } = await host('tool-host')
    const plugin = await scopeOf(root, 'official-plugin')
    standing.scope = plugin.ctx
    expect(await ensure(generations)).toHaveProperty('ok.state', 'loaded')
    expect(rows(registry)).toHaveLength(1)
    await plugin.leave()
    expect(rows(registry)).toEqual([])
    expect(asked.residency).toBe(0)
  })

  it('stands again, once, when it is brought back, though a call under way still has the one that went', async () => {
    const { root, registry, standing, host } = await world()
    const { generations } = await host('tool-host')
    const first = await scopeOf(root, 'official-plugin')
    standing.scope = first.ctx
    const { key } = unbox(await ensure(generations))
    const pinned = unbox(registry.pins(key))
    await first.leave()
    expect(rows(registry)).toEqual([])
    standing.scope = (await scopeOf(root, 'official-plugin')).ctx
    expect(await ensure(generations)).toHaveProperty('ok.state', 'loaded')
    expect(await ensure(generations)).toHaveProperty('ok.state', 'recognized')
    expect(rows(registry)).toHaveLength(1)
    expect(pinned).toBeDefined()
  })

  it('is not loaded by anybody on a scope that has gone, nor on one that goes meanwhile', async () => {
    const { root, registry, standing, host } = await world()
    const { generations } = await host('tool-host')
    const gone = await scopeOf(root, 'official-plugin')
    standing.scope = gone.ctx
    await gone.leave()
    expect(await ensure(generations)).toHaveProperty('failure.kind', 'unavailable')
    const going = await scopeOf(root, 'official-plugin')
    standing.scope = going.ctx
    standing.before = () => going.leave()
    expect(await ensure(generations)).toHaveProperty('failure.kind', 'unavailable')
    expect(rows(registry)).toEqual([])
  })

  it('goes with its host too: the next host loads it anew, and there is never a second one', async () => {
    const { root, registry, standing, host } = await world()
    const first = await host('tool-host')
    standing.scope = (await scopeOf(root, 'official-plugin')).ctx
    expect(await ensure(first.generations)).toHaveProperty('ok.state', 'loaded')
    await first.leave()
    expect(rows(registry)).toEqual([])
    const second = await host('tool-host')
    expect(rows(registry)).toEqual([])
    expect(await ensure(second.generations)).toHaveProperty('ok.state', 'loaded')
    expect(rows(registry)).toHaveLength(1)
  })

  it('is let go of by the coordinator as any other, once nobody holds it', async () => {
    const { root, registry, asked, standing, host } = await world()
    const { generations } = await host('tool-host')
    standing.scope = (await scopeOf(root, 'official-plugin')).ctx
    const { key } = unbox(await ensure(generations))
    expect(await generations.unload({ key })).toEqual(succeed({ state: 'released' }))
    expect(asked.residency).toBeGreaterThan(0)
    expect(rows(registry)).toEqual([])
    expect(await ensure(generations)).toHaveProperty('ok.state', 'loaded')
  })

  it('stands on the host where its source names no scope', async () => {
    const { root, registry, host } = await world()
    const { generations, leave } = await host('tool-host')
    const plugin = await scopeOf(root, 'official-plugin')
    expect(await ensure(generations)).toHaveProperty('ok.state', 'loaded')
    await plugin.leave()
    expect(rows(registry)).toHaveLength(1)
    await leave()
    expect(rows(registry)).toEqual([])
  })
})
