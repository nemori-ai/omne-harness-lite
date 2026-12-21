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
  }>

/** The tenant setting that says whether the sessions of the tenant share one login state; a setting cannot carry an enum. */
export const BROWSER_SHARED_LOGIN = 'sharedLogin'
export const browserSettings: ToolSettingsDeclaration = {
  schema: {
    vocabulary,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      properties: { [BROWSER_SHARED_LOGIN]: { type: 'boolean' } },
    }),
    descriptions: [
      {
        path: BROWSER_SHARED_LOGIN,
        text: 'true: the sessions of the tenant share one login state. false: each session has its own.',
      },
    ],
  },
  defaults: tree({ [BROWSER_SHARED_LOGIN]: false }),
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
