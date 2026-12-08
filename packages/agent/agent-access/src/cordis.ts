import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey, defineAccessPlugin } from '@omne-harness/access-cordis-contract/cordis'
import { agentProtocol } from '@omne-harness/agent-protocol'
import { createAgentContribution } from './contribution.ts'
import type { AgentDefinitions, AgentPrincipals, SessionLoops } from './ports.ts'

export type AgentAccessPluginInput = Readonly<{
  principals: (ctx: Context) => AgentPrincipals
  definitions: (ctx: Context) => AgentDefinitions | undefined
  loops: (ctx: Context) => SessionLoops | undefined
}>

const AGENT_ACCESS_PLUGIN = 'agent-access'

/** Mounts agent/v1 on the access registry. The definitions and the loops are taken at each call, so the protocol stays while they are away. */
export function createAgentAccessPlugin(input: AgentAccessPluginInput): Plugin.Object {
  return {
    name: AGENT_ACCESS_PLUGIN,
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      ctx.plugin(
        defineAccessPlugin({
          name: `${AGENT_ACCESS_PLUGIN}.contribution`,
          protocol: agentProtocol,
          handlers: () =>
            createAgentContribution({
              principals: input.principals(ctx),
              definitions: () => input.definitions(ctx),
              loops: () => input.loops(ctx),
            }),
        }),
      )
    },
  }
}
