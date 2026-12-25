import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis'
import { officialPlugin, type OfficialPluginDefinition } from '@omne-harness/plugin-official/cordis'
import * as fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  heldOf,
  listedBy,
  made,
  note,
  noteRoot,
  serviceOf,
  settled,
  world,
  type World,
} from './support.ts'

const Outer = serviceOf('outer')
const Inner = serviceOf('inner')
const STEPS = ['outer', 'inner', 'withdraw'] as const
type Step = (typeof STEPS)[number]

/** The switch of the service inside: a plugin that brings `inner` while it is on. */
function innerSwitch() {
  let on = true
  let host: Context | undefined
  let fiber: Fiber | undefined
  return {
    plugin: {
      name: 'thing-inner',
      apply(ctx: Context) {
        host = ctx
        fiber = on ? ctx.plugin(Inner) : undefined
        ctx.effect(() => () => void (host = fiber = undefined))
      },
    },
    get on() {
      return on
    },
    async turn() {
      on = !on
      if (on) fiber = host?.plugin(Inner)
      else await fiber?.dispose()
    },
  }
}

/** Walks the table of the specification: its members are there exactly when it is installed and its needs are met. */
async function walk(
  steps: readonly Step[],
  definition: OfficialPluginDefinition,
  install: (definition: OfficialPluginDefinition) => Plugin.Object,
): Promise<Readonly<{ world: World; wrong: string | undefined }>> {
  const here = await world()
  const inner = innerSwitch()
  const outer = { on: true, fiber: here.ctx.plugin(Outer) as Fiber | undefined }
  const whole = { ...definition, inside: [inner.plugin] }
  const fiber = here.ctx.plugin(install(whole))
  await fiber.await()
  await settled()
  let installed = true
  const all = listedBy(whole)
  const wrongAt = (step: string): string | undefined => {
    const expected = installed && outer.on && inner.on ? all : []
    const held = heldOf(here.registry(), 'thing')
    if (JSON.stringify(held) !== JSON.stringify(expected))
      return `${step}: holds ${held.join()} instead of ${expected.join()}`
    const partly = here.seen.find(each => ![0, all.length].includes(heldOf(each, 'thing').length))
    return partly === undefined ? undefined : `${step}: seen with ${heldOf(partly, 'thing').join()}`
  }
  let wrong = wrongAt('installed')
  for (const step of steps) {
    if (wrong !== undefined) break
    if (step === 'inner') await inner.turn()
    if (step === 'outer') {
      if (outer.on) await outer.fiber?.dispose()
      else outer.fiber = here.ctx.plugin(Outer)
      outer.on = !outer.on
    }
    if (step === 'withdraw' && installed) {
      await fiber.dispose()
      installed = false
    }
    await settled()
    if (installed) await fiber.await()
    wrong = wrongAt(step)
  }
  return { world: here, wrong }
}

const definition = async (): Promise<OfficialPluginDefinition> => ({
  name: 'thing',
  summary: 'A thing.',
  root: await noteRoot('one'),
  needs: ['outer'],
  members: [note('one'), made('first', { needs: ['inner'] }), made('second')],
})

it('at any moment the registry holds all its members or none of them', async () => {
  const thing = await definition()
  await fc.assert(
    fc.asyncProperty(fc.array(fc.constantFrom(...STEPS), { maxLength: 8 }), async steps => {
      const { wrong } = await walk(steps, thing, each => officialPlugin(each).plugin)
      expect(wrong).toBeUndefined()
    }),
    { numRuns: 60 },
  )
})

it('the walk tells a plugin that puts its members one by one', async () => {
  const thing = await definition()
  const oneByOne = (each: OfficialPluginDefinition): Plugin.Object => ({
    name: 'thing',
    inject: ['dynamis', 'assetCategories'],
    async apply(ctx) {
      for (const [at, member] of each.members.entries())
        await ctx.plugin(
          officialPlugin({ ...each, name: `thing-${String(at)}`, members: [member] }).plugin,
        )
    },
  })
  const { wrong } = await walk([], thing, oneByOne)
  expect(wrong).toMatch(/holds|seen/u)
})
