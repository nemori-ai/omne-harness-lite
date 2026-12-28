import { stepLimit } from '@omne-harness/session-adapters'
import { releaseLoopCallSources } from '../../entry/named-calls.ts'
import { sessionOthersChangedKey } from '../session-others-changed/service.ts'
import { sessionCopiesKey } from '../workspace-copies/service.ts'
import { systemExtensionsOf } from '../system-extensions/index.ts'
import { stepLimitPorts } from '../workspace/before-step.ts'
import { enabledExtensionsOf } from './enabled-extensions.ts'
import { createAgentHostRow, type AgentHostRowInput } from './index.ts'

/** What this release gives its Agent host; an entry adds what only it can tell. */
export const releaseAgentHost = Object.freeze({
  ...releaseLoopCallSources,
  enabledExtensionsOf,
  systemExtensionsOf,
  inputArrivalsOf: ctx => ({
    async bringIn({ principal, tenant, execution, signal }) {
      const { within, done } = stepLimit(stepLimitPorts(ctx), tenant, signal)
      try {
        const stood = await ctx
          .get(sessionCopiesKey, false)
          ?.beforeStep({ principal, tenant, execution, within })
        const told = await ctx
          .get(sessionOthersChangedKey, false)
          ?.bringIn({ principal, tenant, signal, within })
        return { ...stood, isMore: told === 'told' || stood?.isMore === true }
      } finally {
        done()
      }
    },
  }),
}) satisfies AgentHostRowInput

export const agentHostRow = createAgentHostRow(releaseAgentHost)
