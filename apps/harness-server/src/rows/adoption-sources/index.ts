import type { Context, Plugin } from '@deepseek-ai/cordis'
import { definitionMappingsKey } from '../agent-adoptions/definition-mappings.ts'
import {
  sessionAdoptionSourceKey,
  sessionWorkPrincipalsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { AdoptionSourcesImpl } from './sources.ts'

export { createAdoptionPlanner } from './planner.ts'
export type { AdoptionDefinition, AdoptionPlannerInput, AdoptionPlannerOptions } from './planner.ts'

const plugin: Plugin.Object = {
  name: 'adoption-sources',
  inject: [definitionMappingsKey, sessionWorkPrincipalsKey],
  apply(ctx: Context) {
    new AdoptionSourcesImpl(ctx, ctx.definitionMappings)
  },
}

export const adoptionSourcesRow = defineRow({
  row: 'adoption-sources',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [sessionAdoptionSourceKey],
    injects: [definitionMappingsKey, sessionWorkPrincipalsKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
