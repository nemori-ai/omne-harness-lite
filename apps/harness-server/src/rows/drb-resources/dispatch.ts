import type { DispatchMemberPorts } from '@omne-harness/dispatch-drb'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { AgentDefinitionCatalog } from '../agent-adoptions/definition-catalog.ts'

/** The definitions the tenant sees now, without a turn: a DRB is asked outside any one session. */
export function dispatchMemberPorts(
  catalog: () => Pick<AgentDefinitionCatalog, 'listingOf'> | undefined,
): DispatchMemberPorts {
  return {
    async typeOf(asker, name) {
      const tenant = tenantCodec.parse(asker.tenant)
      if (!tenant.ok) return { kind: 'read', type: null }
      const seen = await catalog()?.listingOf(tenant.value, name)
      if (seen === undefined)
        return { kind: 'unavailable', reason: 'the agent definitions cannot be read now' }
      return { kind: 'read', type: seen?.type ?? null }
    },
  }
}
