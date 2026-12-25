import type { AccessContribution, AnswerOf } from '@omne-harness/access-cordis-contract'
import type { AgentProtocol } from '@omne-harness/agent-protocol'
import { actingOf } from './acting.ts'
import { createLoopObservation } from './observe-loop.ts'
import type {
  AgentDefinitionRead,
  AgentDefinitions,
  AgentPrincipals,
  SessionLoopRead,
  SessionLoops,
} from './ports.ts'

export type AgentContributionInput = Readonly<{
  principals: AgentPrincipals
  definitions: () => AgentDefinitions | undefined
  loops: () => SessionLoops | undefined
}>

type Operations = AgentProtocol['operations']

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const DENIED = Object.freeze({ outcome: 'denied' as const })
const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: Object.freeze({}) })

function definitionAnswer(
  read: AgentDefinitionRead,
): AnswerOf<Operations['read-agent-definition']> {
  switch (read.kind) {
    case 'found':
      return { outcome: 'succeeded', body: read.definition }
    case 'absent':
      return NOT_FOUND
    case 'unavailable':
      return UNAVAILABLE
  }
}

function loopAnswer(read: SessionLoopRead): AnswerOf<Operations['read-session-loop']> {
  switch (read.kind) {
    case 'read':
      return { outcome: 'succeeded', body: read.loop }
    case 'absent':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
  }
}

export function createAgentContribution(
  input: AgentContributionInput,
): Omit<AccessContribution<AgentProtocol>, 'protocol'> {
  const acting = actingOf(input.principals)
  return {
    operations: {
      async 'read-agent-definition'(call, body) {
        const admitted = await acting(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const definitions = input.definitions()
        if (definitions === undefined) return UNAVAILABLE
        try {
          return definitionAnswer(await definitions.named(body.tenant, body.name))
        } catch {
          return UNAVAILABLE
        }
      },
      async 'list-agent-definitions'(call, body) {
        const admitted = await acting(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const definitions = input.definitions()
        if (definitions === undefined) return UNAVAILABLE
        try {
          const listed = await definitions.visible(body.tenant)
          if (listed.kind !== 'listed') return UNAVAILABLE
          const { definitions: usable, unusable = [] } = listed
          return { outcome: 'succeeded', body: { definitions: usable, unusable } }
        } catch {
          return UNAVAILABLE
        }
      },
      async 'read-session-loop'(call, { tenant, session }) {
        const admitted = await acting(call.principal, tenant)
        if ('outcome' in admitted) return admitted
        const loops = input.loops()
        if (loops === undefined) return UNAVAILABLE
        try {
          return loopAnswer(await loops.read({ principal: admitted.principal, tenant, session }))
        } catch {
          return UNAVAILABLE
        }
      },
    },
    observations: {
      'observe-session-loop': createLoopObservation({ acting, loops: input.loops }),
    },
  }
}
