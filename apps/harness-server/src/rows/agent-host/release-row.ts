import { releaseLoopCallSources } from '../../entry/named-calls.ts'
import { sessionOthersChangedKey } from '../session-others-changed/service.ts'
import { sessionCopiesKey } from '../workspace-copies/service.ts'
import { systemExtensionsOf } from '../system-extensions/index.ts'
import { enabledExtensionsOf } from './enabled-extensions.ts'
import { createAgentHostRow, type AgentHostRowInput } from './index.ts'

/** What this release gives its Agent host; an entry adds what only it can tell. */
export const releaseAgentHost = Object.freeze({
  ...releaseLoopCallSources,
  enabledExtensionsOf,
  systemExtensionsOf,
  inputArrivalsOf: ctx => ({
    async bringIn({ principal, tenant, signal }) {
      await ctx.get(sessionCopiesKey, false)?.beforeStep({ principal, tenant })
      const told = ctx.get(sessionOthersChangedKey, false)?.bringIn({ principal, tenant, signal })
      return (await told) === 'told'
    },
  }),
}) satisfies AgentHostRowInput

export const agentHostRow = createAgentHostRow(releaseAgentHost)
