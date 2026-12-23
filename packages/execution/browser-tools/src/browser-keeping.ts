import type { BrowserIdentity } from '@omne-harness/browser-contract'
import type { ToolSettingsDeclaration } from '@omne-harness/tool-contract'
import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import {
  adoption as vocabulary,
  attachSiteKeeping,
  siteKeepingOf,
  tree,
  type PersonStanding,
  type RememberedField,
  type SiteKeepingPort,
} from '@omne-harness/tool-definitions/authoring'

export type { PersonStanding, RememberedField }
/** What the assembly keeps for sign-ins: the values remembered for a site, whether a person can be asked now,
 * and whose login state a new tab opens with. */
export type BrowserKeepingPort = SiteKeepingPort &
  Readonly<{
    /** Whose login state a new tab opens with, as the tenant set it. */
    identity(): Promise<BrowserIdentity>
    /** How long a tab may stay with a person who does nothing in it, as the tenant set it; null: for good. */
    returnAfterMs(): Promise<number | null>
  }>

/** The tenant setting that says whether the sessions of the tenant share one login state; a setting cannot carry an enum. */
export const BROWSER_SHARED_LOGIN = 'sharedLogin'
/** How long a tab may stay with a person who does nothing in it. */
export const BROWSER_RETURN_AFTER = 'returnAfterMinutes'
export const BROWSER_RETURN_AFTER_DEFAULT = 30
/** The time a setting of so many minutes means: none for zero. */
export const returnAfterMsOf = (minutes: number): number | null =>
  minutes === 0 ? null : minutes * 60_000

export const browserSettings: ToolSettingsDeclaration = {
  schema: {
    vocabulary,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      properties: {
        [BROWSER_SHARED_LOGIN]: { type: 'boolean' },
        [BROWSER_RETURN_AFTER]: { type: 'integer', minimum: 0, maximum: 1_440 },
      },
    }),
    descriptions: [
      {
        path: BROWSER_SHARED_LOGIN,
        text: 'true: the sessions of the tenant share one login state. false: each session has its own.',
      },
      {
        path: BROWSER_RETURN_AFTER,
        text: 'Minutes after which a tab a person has, unlocked, and does nothing in goes back to the agent. 0: never.',
      },
    ],
  },
  defaults: tree({
    [BROWSER_SHARED_LOGIN]: false,
    [BROWSER_RETURN_AFTER]: BROWSER_RETURN_AFTER_DEFAULT,
  }),
  items: [
    {
      path: [BROWSER_SHARED_LOGIN],
      category: 'preference',
      sensitive: false,
      presentation: {
        title: '共用登录状态',
        description:
          '打开时，这个租户的会话共用一份登录状态：登录一次，之后的会话打开就是登录状态；它由服务器存在秘密保管里，浏览器自己不落盘。关闭时，每个会话各登各的。',
        impact: 'A new tab opens with the new choice; tabs already open keep theirs.',
        clear: 'Each session has its own login state again.',
        adoption: 'next-read',
      },
    },
    {
      path: [BROWSER_RETURN_AFTER],
      category: 'preference',
      sensitive: false,
      presentation: {
        title: '没人动就交回',
        description:
          '你接管的一页，或 agent 请你帮忙的一页，这么多分钟没人动，就自动交回给 agent。锁住的一页不会交回。填 0 表示从不自动交回。',
        impact: 'A tab a person takes from now on goes back to the agent after this many minutes.',
        clear: 'A tab nobody touches goes back after thirty minutes again.',
        unit: '分钟',
        adoption: 'next-read',
      },
    },
  ],
}

export function browserKeepingOf(
  context: ToolExecutionContext | ToolSegmentContext,
): BrowserKeepingPort | undefined {
  return siteKeepingOf(context) as BrowserKeepingPort | undefined
}

export function attachBrowserKeeping(
  scope: ToolExecutionScope,
  value: BrowserKeepingPort,
): ToolExecutionScope {
  return attachSiteKeeping(scope, value)
}
