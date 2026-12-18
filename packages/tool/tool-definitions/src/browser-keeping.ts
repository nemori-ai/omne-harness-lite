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
/** What the assembly keeps for sign-ins: the values remembered for a site, and whether a person can be asked now. */
export type BrowserKeepingPort = Readonly<{
  remembered(origin: string): Promise<readonly RememberedField[] | 'unavailable'>
  /** A one-time reference is kept by its value, which does not pass through the tool. */
  remember(
    origin: string,
    values: readonly Readonly<{ name: string; value: FillValue }>[],
  ): Promise<'remembered' | 'not-remembered'>
  personAnswers(): Promise<boolean>
  /** Whose login state a new tab opens with, as the tenant set it. */
  identity(): Promise<BrowserIdentity>
}>

/** The tenant setting that says whose login state a new tab opens with. */
export const BROWSER_IDENTITY = 'identity'
export const browserSettings: ToolSettingsDeclaration = {
  schema: {
    vocabulary,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      properties: { [BROWSER_IDENTITY]: { type: 'string', enum: ['session', 'tenant'] } },
    }),
    descriptions: [
      {
        path: BROWSER_IDENTITY,
        text: 'session: each session has its own login state. tenant: the sessions of the tenant share one.',
      },
    ],
  },
  defaults: tree({ [BROWSER_IDENTITY]: 'session' }),
  items: [
    {
      path: [BROWSER_IDENTITY],
      category: 'preference',
      sensitive: false,
      presentation: {
        title: '登录状态',
        description:
          'session：每个会话各登各的，一个会话登录过的网站，别的会话打开仍是没登录。tenant：这个租户的会话共用一份，登录一次，之后的会话打开就是登录状态；它由服务器存在秘密保管里，浏览器自己不落盘。',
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
