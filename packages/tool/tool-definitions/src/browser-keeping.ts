import type { FillValue } from '@omne-harness/execution-environment-contract'
import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { contextPort } from './context-port.ts'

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
}>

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
