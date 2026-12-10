import { tenantEquals } from '@omne-harness/legal-identity'
import type * as M from '@omne-harness/model-contract'
import type { Adoption } from './refs.js'
import type { AssemblyInput } from './values.js'

/** The model the call a request continues went to, as the record of that call tells it. */
export type PreviousModel = Readonly<{
  call: M.ModelCallId
  profile: Adoption
  route: string
  parameters: readonly M.Parameter[]
  window: string
}>

/** The model of the continued call, where a summary request may go to it: a wider window than this one's would keep more than this one takes. */
export function previousModelOf(input: AssemblyInput<unknown>): PreviousModel | null {
  const adopted = input.adopted
  if (adopted === null || !tenantEquals(adopted.call.tenant, input.identity.access.tenant))
    return null
  const { profile, sent } = adopted.coverage.model
  if (sent === undefined) return null
  const own = BigInt(input.selection.profile.definition.context.window.provided)
  return BigInt(sent.window) > own ? null : { call: adopted.call.call, profile, ...sent }
}
