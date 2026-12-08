import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey, defineAccessPlugin } from '@omne-harness/access-cordis-contract/cordis'
import { liveProtocol } from '@omne-harness/live-protocol'
import { createLiveContribution } from './contribution.ts'
import type { LiveFaces, LivePrincipals } from './ports.ts'

export type LiveAccessPluginInput = Readonly<{
  principals: (ctx: Context) => LivePrincipals
  legs: (ctx: Context) => LiveFaces | undefined
  /** How long a device may not watch its leg before the server ends it as left. */
  absenceMs: number
}>

const LIVE_ACCESS_PLUGIN = 'live-access'

/** Mounts live/v1; when it goes, every leg it opened that has not ended ends as lost, and the device hangs up. */
export function createLiveAccessPlugin(input: LiveAccessPluginInput): Plugin.Object {
  return {
    name: LIVE_ACCESS_PLUGIN,
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      const legs = () => input.legs(ctx)
      const { contribution, held } = createLiveContribution({
        principals: input.principals(ctx),
        legs,
        absenceMs: input.absenceMs,
      })
      ctx.plugin(
        defineAccessPlugin({
          name: `${LIVE_ACCESS_PLUGIN}.contribution`,
          protocol: liveProtocol,
          handlers: () => contribution,
        }),
      )
      ctx.effect(() => () => void held.loseAll(), 'live-access.lose-held')
    },
  }
}
