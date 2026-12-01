import type { Context } from '@deepseek-ai/cordis'
import type { CategoryPortrait } from '@omne-harness/assets'
import { tenantCodec } from '@omne-harness/legal-identity'
import { toolPortrait } from '@omne-harness/tool-definitions'
import { registrantOf, releaseCurrentDefinitions } from '../../entry/tool-release.ts'
import { namedUngated } from '../../entry/tool-release-manifest.ts'
import { agentDefinitionCatalogKey } from '../agent-adoptions/definition-catalog.ts'

/** The portrait of a tool: its definition read as the tool category's effect reads it, and who names it. */
export function toolPortraitOf(ctx: Context): CategoryPortrait {
  const definitions = releaseCurrentDefinitions(ctx)
  return toolPortrait({
    async definitionOf(tenantRef, name) {
      const tenant = tenantCodec.parse(tenantRef)
      const registrant = registrantOf(ctx)
      if (!tenant.ok || registrant === undefined) return undefined
      const asker = { name, tenant: tenant.value, principal: registrant.principal }
      const current = await definitions.current(asker)
      return 'ok' in current && current.ok !== null ? current.ok : undefined
    },
    ungated: namedUngated,
    async carriersOf(tenantRef, capability) {
      const tenant = tenantCodec.parse(tenantRef)
      const catalog = ctx.get(agentDefinitionCatalogKey)
      if (!tenant.ok || catalog === undefined) return undefined
      const all = await catalog.definitionReferences(tenant.value)
      return all?.flatMap(({ name, references }) => {
        const named = references.find(
          ({ capability: ref }) =>
            ref.category === capability.category && ref.name === capability.name,
        )
        return named === undefined ? [] : [{ agent: name, resident: named.resident === true }]
      })
    },
  })
}
