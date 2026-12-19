import type { BrowserIdentity, FillValue } from '@omne-harness/execution-environment-contract'
import type { ToolSettingsDeclaration } from '@omne-harness/tool-contract'
import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { contextPort } from './context-port.ts'
import { adoption as vocabulary, tree } from './protocol.ts'

export type RememberedField = Readonly<{ name: string; reference: string }>
/** Whether a person can be asked in the session of the call now; `unavailable` when that cannot be read. */
export type PersonStanding = 'can-ask' | 'cannot-ask' | 'unavailable'
/** What the assembly keeps for sign-ins: the values remembered for a site, and whether a person can be asked now. */
export type BrowserKeepingPort = Readonly<{
  remembered(origin: string): Promise<readonly RememberedField[] | 'unavailable'>
  /** A one-time reference is kept by its value, which does not pass through the tool. */
  remember(
    origin: string,
    values: readonly Readonly<{ name: string; value: FillValue }>[],
  ): Promise<'remembered' | 'not-remembered'>
  personAnswers(): Promise<PersonStanding>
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

const port = contextPort<BrowserKeepingPort>()

export function browserKeepingOf(
  context: ToolExecutionContext | ToolSegmentContext,
): BrowserKeepingPort | undefined {
  return port.of(context)
}

export function attachBrowserKeeping(
  scope: ToolExecutionScope,
  value: BrowserKeepingPort,
): ToolExecutionScope {
  return port.attach(scope, value)
}
