import type { Context } from '@deepseek-ai/cordis'
import type { SettingName } from '@omne-harness/session-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import { WEB_PAGE } from './settings.ts'

export type SessionAsking = Parameters<SessionContextBlock['read']>

/** What the plugin asks of the application. */
export type ResearchHost = Readonly<{
  /** The services that `isNamedBy` reads by. */
  needs: readonly string[]
  /** The value of a setting in effect for a session; null when the session cannot have it of its own, undefined when it cannot be read now. */
  settingOf(ctx: Context, setting: SettingName, ...asking: SessionAsking): Promise<unknown>
  /** Whether the agent of the session a loop extension is called for names it itself; false when it cannot be told now. */
  isNamedBy(ctx: Context, given: unknown, extension: string): Promise<boolean>
}>

export const WEB_PAGE_BLOCK = 'deep-research.web-page'

/** Tells the researcher whether the person wants the page of a report; nothing in any other session. */
export const webPageBlock = (ctx: Context, host: ResearchHost): SessionContextBlock => ({
  async read(access, work) {
    const value = await host.settingOf(ctx, WEB_PAGE, access, work)
    if (value === null) return null
    return typeof value === 'boolean' ? { wanted: value } : undefined
  },
})
