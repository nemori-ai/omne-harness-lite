import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey, defineAccessPlugin } from '@omne-harness/access-cordis-contract/cordis'
import { computerProtocol } from '@omne-harness/computer-protocol'
import { createComputerContribution } from './contribution.ts'
import type { ComputerPrincipals, DesktopPeople, HandoffCards, WindowSessions } from './ports.ts'

export type ComputerAccessPluginInput = Readonly<{
  principals: (ctx: Context) => ComputerPrincipals
  people: (ctx: Context) => DesktopPeople | undefined
  sessions: (ctx: Context) => WindowSessions | undefined
  cards: (ctx: Context) => HandoffCards | undefined
}>

const COMPUTER_ACCESS_PLUGIN = 'computer-access'

/** Mounts computer/v1 on the access registry. The desktop is asked for at each call, so the protocol stays while it is away. */
export function createComputerAccessPlugin(input: ComputerAccessPluginInput): Plugin.Object {
  return {
    name: COMPUTER_ACCESS_PLUGIN,
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      ctx.plugin(
        defineAccessPlugin({
          name: `${COMPUTER_ACCESS_PLUGIN}.contribution`,
          protocol: computerProtocol,
          handlers: () =>
            createComputerContribution({
              principals: input.principals(ctx),
              people: () => input.people(ctx),
              sessions: () => input.sessions(ctx),
              cards: () => input.cards(ctx),
            }),
        }),
      )
    },
  }
}
