import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { createImContribution } from './contribution.ts'
import type { AccountMaking, ImEntrance, ImFace, ImFeed, ShowingPlace } from './ports.ts'

export type ImAccessPluginInput = Readonly<{
  im: (ctx: Context) => ImFace | undefined
  entrance: (ctx: Context) => ImEntrance
  making: (ctx: Context) => AccountMaking
  showing: (ctx: Context) => ShowingPlace
  changes: (ctx: Context) => ImFeed | undefined
}>

export function createImAccessPlugin(input: ImAccessPluginInput): Plugin.Object {
  return {
    name: 'im-access',
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      const contribution = createImContribution({
        im: () => input.im(ctx),
        entrance: input.entrance(ctx),
        making: input.making(ctx),
        showing: input.showing(ctx),
        changes: () => input.changes(ctx),
      })
      ctx.accessRegistry.mount(contribution)
    },
  }
}
