import type { FillValue } from '@omne-harness/tool-contract'
import type {
  ToolExecutionContext,
  ToolExecutionScope,
  ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { contextPort } from './context-port.ts'

export type RememberedField = Readonly<{ name: string; reference: string }>
/** Whether a person can be asked in the session of the call now; `unavailable` when that cannot be read. */
export type PersonStanding = 'can-ask' | 'cannot-ask' | 'unavailable'
/** What the assembly keeps for a site's sign-in: the values remembered for it, and whether a person can be asked now. */
export type SiteKeepingPort = Readonly<{
  remembered(origin: string): Promise<readonly RememberedField[] | 'unavailable'>
  /** A one-time reference is kept by its value, which does not pass through the tool. */
  remember(
    origin: string,
    values: readonly Readonly<{ name: string; value: FillValue }>[],
  ): Promise<'remembered' | 'not-remembered'>
  personAnswers(): Promise<PersonStanding>
}>

const port = contextPort<SiteKeepingPort>()

export function siteKeepingOf(
  context: ToolExecutionContext | ToolSegmentContext,
): SiteKeepingPort | undefined {
  return port.of(context)
}

export function attachSiteKeeping(
  scope: ToolExecutionScope,
  value: SiteKeepingPort,
): ToolExecutionScope {
  return port.attach(scope, value)
}
