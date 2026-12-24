import type { Context, Plugin } from '@deepseek-ai/cordis'
import { accessRegistryKey, defineAccessPlugin } from '@omne-harness/access-cordis-contract/cordis'
import { browserProtocol } from '@omne-harness/browser-protocol'
import { createBrowserContribution } from './contribution.ts'
import type {
  AgentNotices,
  BrowserPeople,
  BrowserPrincipals,
  BrowserRemembered,
  BrowserSettings,
  BrowserSights,
  HandoffCards,
  SessionScopes,
} from './ports.ts'

export type BrowserAccessPluginInput = Readonly<{
  principals: (ctx: Context) => BrowserPrincipals
  scopes: (ctx: Context) => SessionScopes | undefined
  people: (ctx: Context) => BrowserPeople | undefined
  remembered: (ctx: Context) => BrowserRemembered | undefined
  settings: (ctx: Context) => BrowserSettings | undefined
  notices: (ctx: Context) => AgentNotices | undefined
  cards: (ctx: Context) => HandoffCards | undefined
  sights: (ctx: Context) => BrowserSights | undefined
}>

const BROWSER_ACCESS_PLUGIN = 'browser-access'

/** Mounts browser/v2 on the access registry. What it reaches is taken at each call, so the protocol stays while it is away. */
export function createBrowserAccessPlugin(input: BrowserAccessPluginInput): Plugin.Object {
  return {
    name: BROWSER_ACCESS_PLUGIN,
    inject: [accessRegistryKey],
    apply(ctx: Context) {
      ctx.plugin(
        defineAccessPlugin({
          name: `${BROWSER_ACCESS_PLUGIN}.contribution`,
          protocol: browserProtocol,
          handlers: () =>
            createBrowserContribution({
              principals: input.principals(ctx),
              scopes: () => input.scopes(ctx),
              people: () => input.people(ctx),
              remembered: () => input.remembered(ctx),
              settings: () => input.settings(ctx),
              notices: () => input.notices(ctx),
              cards: () => input.cards(ctx),
              sights: () => input.sights(ctx),
            }),
        }),
      )
    },
  }
}
