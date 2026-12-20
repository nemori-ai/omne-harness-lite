import { tenantEquals } from '@omne-harness/legal-identity'
import type * as M from '@omne-harness/model-contract'
import type { AssemblyInput, PrefixBreakReason } from './values.js'

type Chain = Pick<M.AssembledModelInput, 'followUp' | 'change' | 'continues'>

const CHANGES: Readonly<Record<Exclude<PrefixBreakReason, 'model-changed'>, M.DeclaredChange>> = {
  unchanged: 'none',
  'system-prompt-changed': 'system-prompt',
  'tool-set-changed': 'tool-set',
  compaction: 'compaction',
  'extension-altered': 'extension',
  'content-withdrawn': 'withdrawn',
  'media-heard': 'media-heard',
}

/** The main loop is continued by its next request; a request to another recipient begins a chain of its own. */
export function chainFor<P>(input: AssemblyInput<P>, reason: PrefixBreakReason): Chain {
  const followUp = input.identity.purpose === 'main' ? 'expected' : 'none'
  const adopted = input.adopted
  if (
    reason === 'model-changed' ||
    adopted === null ||
    !tenantEquals(adopted.call.tenant, input.identity.access.tenant)
  )
    return { followUp, change: 'none', continues: null }
  return { followUp, change: CHANGES[reason], continues: adopted.call.call }
}
