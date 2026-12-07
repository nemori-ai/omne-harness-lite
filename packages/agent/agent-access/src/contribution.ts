import type { AccessContribution, AnswerOf } from '@omne-harness/access-cordis-contract'
import type { AgentProtocol } from '@omne-harness/agent-protocol'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { AgentDefinitionRead, AgentDefinitions, AgentPrincipals } from './ports.ts'

export type AgentContributionInput = Readonly<{
  principals: AgentPrincipals
  definitions: () => AgentDefinitions | undefined
}>

type Answer = AnswerOf<AgentProtocol['operations']['read-agent-definition']>

const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: Object.freeze({}) })

function answerOf(read: AgentDefinitionRead): Answer {
  switch (read.kind) {
    case 'found':
      return { outcome: 'succeeded', body: read.definition }
    case 'absent':
      return NOT_FOUND
    case 'unavailable':
      return UNAVAILABLE
  }
}

export function createAgentContribution(
  input: AgentContributionInput,
): Omit<AccessContribution<AgentProtocol>, 'protocol'> {
  return {
    operations: {
      async 'read-agent-definition'(call, body) {
        const tenant = tenantCodec.encode(body.tenant)
        if (!tenant.ok) throw new TypeError('agent-access: tenant is not a minted TenantId')
        let issued: Awaited<ReturnType<AgentPrincipals['actingFor']>>
        try {
          issued = await input.principals.actingFor(call.principal, tenant.value)
        } catch {
          return UNAVAILABLE
        }
        if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
        const definitions = input.definitions()
        if (definitions === undefined) return UNAVAILABLE
        try {
          return answerOf(await definitions.named(body.tenant, body.name))
        } catch {
          return UNAVAILABLE
        }
      },
    },
    observations: {},
  }
}
