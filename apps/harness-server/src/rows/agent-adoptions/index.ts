import type { Context, Plugin } from '@deepseek-ai/cordis'
import { agentAdoptionsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { agentDefinitionCategory } from '@omne-harness/agent-host-local/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { agentDefinitionCatalogKey } from './definition-catalog.ts'
import { contentDigest, definitionMappingsKey } from './definition-mappings.ts'
import { DEFINITION_CATEGORY } from './entry.ts'
import { defineRow } from '../../row.ts'
import { agentAdoptionsConfig, type AgentAdoptionsConfig } from './config.ts'
import { definitionEffectOf } from './definition-effect.ts'
import { createDefinitionReading } from './held-definitions.ts'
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
    const readable = (category: string): boolean => {
      const listing = ctx.get(assetCategoriesKey)?.view.describe(category, null)
      return listing !== undefined && 'point' in listing
    }
    const brought = () =>
      readable(DEFINITION_CATEGORY)
        ? (ctx.get(assetCategoriesKey)?.official() ?? 'unavailable')
        : 'unavailable'
    const official = createOfficialDefinitions({ official: brought, served })
    const layers = definitionLayersOf(ctx)
    const reading = createDefinitionReading({ config, official, readable, layers, served })
    ctx.plugin(agentDefinitionCategory(definitionEffectOf(ctx), agentPortraitOf(ctx, reading)))
    new AgentAdoptionsImpl(ctx, reading)
    new DefinitionMappingsImpl(ctx, { identity: contentDigest(config), defaultDefinition }, reading)
    new AgentDefinitionCatalogImpl(ctx, official, reading)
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
