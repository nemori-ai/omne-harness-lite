import type { Context } from '@deepseek-ai/cordis'
import type { Failure, LoopDefinitions } from '@omne-harness/agent-contract'
import { LoopDefinitionsService } from '@omne-harness/agent-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import { loopFactsFor } from '../agent-adoptions/loop-facts.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { LOOP_CATEGORY, oneLoop } from './catalog.ts'

export const DEFINITIONS_OWNER = 'agent-loops'

const unavailable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: DEFINITIONS_OWNER,
  diagnostic,
})

/** Agent's loop definitions: a name resolves in the tenant's own layers, as a session selects it. */
export class LoopDefinitionsImpl extends LoopDefinitionsService<unknown> {
  readonly resolve: LoopDefinitions<unknown>['resolve']
  readonly facts: LoopDefinitions<unknown>['facts']
  constructor(ctx: Context) {
    super(ctx)
    const layersOf = askerLayersOf(ctx, LOOP_CATEGORY)
    const factsFor = loopFactsFor(ctx)
    this.facts = async ({ principal, tenant, asks }) => {
      const given = await factsFor({ principal, tenant })(asks)
      if (given === undefined) return fail(unavailable('what the loop asks for cannot be read now'))
      return succeed(given)
    }
    this.resolve = async ({ tenant, name }) => {
      const layers = await layersOf({ tenant })
      if (layers === undefined) return fail(unavailable('the loop definitions cannot be read'))
      const one = await oneLoop(layers, name)
      if (!('ok' in one)) return fail(unavailable(`the loop definition ${name} cannot be read`))
      if (one.ok === null)
        return fail({
          kind: 'invalid',
          field: 'loop',
          reason: `no loop definition is named ${name}`,
        })
      if (one.ok.kind === 'disabled')
        return fail({ kind: 'invalid', field: 'loop', reason: `the loop ${name} is disabled` })
      return succeed({ name, version: one.ok.version, definition: one.ok.definition })
    }
  }
}
