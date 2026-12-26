import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey, defineAccessPlugin } from '@omne-harness/access-cordis-contract/cordis'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { createDrbContribution } from './contribution.ts'
import type { DrbChangeFeed, DrbFaces, DrbPrincipals, NewSessions } from './ports.ts'

export type DrbAccessPluginInput = Readonly<{
  principals: (ctx: Context) => DrbPrincipals
  sessions: NewSessions
  faces: (ctx: Context) => DrbFaces | undefined
  changes: (ctx: Context) => DrbChangeFeed | undefined
}>

const DRB_ACCESS_PLUGIN = 'drb-access'

export function createDrbAccessPlugin(input: DrbAccessPluginInput): Plugin.Object {
  return {
    name: DRB_ACCESS_PLUGIN,
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      ctx.plugin(
        defineAccessPlugin({
          name: `${DRB_ACCESS_PLUGIN}.contribution`,
          protocol: drbProtocol,
          handlers: () =>
            createDrbContribution({
              principals: input.principals(ctx),
              sessions: input.sessions,
              faces: () => input.faces(ctx),
              changes: () => input.changes(ctx),
            }),
        }),
      )
    },
  }
}
