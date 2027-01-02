import type { Context, Plugin } from '@deepseek-ai/cordis'
import { agentAdoptionsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { agentDefinitionCategory } from '@omne-harness/agent-host-local/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { agentDefinitionCatalogKey } from './definition-catalog.ts'
import { contentDigest, definitionMappingsKey } from './definition-mappings.ts'
import { DEFINITION_CATEGORY } from './entry.ts'
import { defineRow } from '../../row.ts'
import { agentAdoptionsConfig, type AgentAdoptionsConfig } from './config.ts'
import { tellBroughtDefinitions } from './brought-definitions.ts'
import { definitionEffectOf } from './definition-effect.ts'
import { createDefinitionReading, type CategoryStanding } from './held-definitions.ts'
import { agentPortraitOf } from './portrait.ts'
import {
  AgentAdoptionsImpl,
  AgentDefinitionCatalogImpl,
  definitionLayersOf,
  DefinitionMappingsImpl,
} from './services.ts'
import { servedDefinitionsKey } from './served-definitions.ts'
import { createOfficialDefinitions } from './official-definitions.ts'

const plugin: Plugin.Object = {
  name: 'agent-adoptions',
  Config: agentAdoptionsConfig,
  apply(ctx: Context, config: AgentAdoptionsConfig) {
    const served = ctx.get(servedDefinitionsKey)
    if (served === undefined)
      throw new Error(
        'the deployment keeps no served definitions: an adopted definition would not outlive its release',
      )
    const { defaultDefinition } = config
    const standing = (category: string): CategoryStanding => {
      const categories = ctx.get(assetCategoriesKey)
      if (categories === undefined) return 'unread'
      const listing = categories.view.describe(category, null)
      if (listing === undefined) return 'absent'
      return 'point' in listing ? 'there' : 'unread'
    }
    const brought = () =>
      standing(DEFINITION_CATEGORY) === 'there'
        ? (ctx.get(assetCategoriesKey)?.official() ?? 'unavailable')
        : 'unavailable'
    const official = createOfficialDefinitions({ official: brought, served })
    const layers = definitionLayersOf(ctx)
    const reading = createDefinitionReading({ config, official, standing, layers, served })
    ctx.plugin(agentDefinitionCategory(definitionEffectOf(ctx), agentPortraitOf(ctx, reading)))
    new AgentAdoptionsImpl(ctx, reading)
    new DefinitionMappingsImpl(ctx, { identity: contentDigest(config), defaultDefinition }, reading)
    new AgentDefinitionCatalogImpl(ctx, official, reading)
    tellBroughtDefinitions(ctx, { layers, official, reading })
  },
}

export const agentAdoptionsRow = defineRow({
  row: 'agent-adoptions',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [agentAdoptionsKey, definitionMappingsKey, agentDefinitionCatalogKey],
    injects: [],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
