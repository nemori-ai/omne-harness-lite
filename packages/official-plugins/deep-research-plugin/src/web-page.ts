import type { Context } from '@deepseek-ai/cordis'
import type { SettingName } from '@omne-harness/session-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import { WEB_PAGE } from './settings.ts'
import type { WorkOf } from './upkeep.ts'

export type SessionAsking = Parameters<SessionContextBlock['read']>

/** What the plugin asks of the application. */
export type ResearchHost = Readonly<{
  /** The services `workOf` reads; what asks it stands only where they do. */
  needs: readonly string[]
  /** The value of a setting in effect for a session; null when the session cannot have it of its own, undefined when it cannot be read now. */
  settingOf(ctx: Context, setting: SettingName, ...asking: SessionAsking): Promise<unknown>
  /** The session a loop extension is called for, and whether work it handed out still runs; undefined when it cannot be told now. */
  workOf(ctx: Context, given: unknown): ReturnType<WorkOf>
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
