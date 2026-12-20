import type { StablePreparation } from './preparation.js'
import type * as M from '@omne-harness/model-contract'
import type { Message } from '@omne-harness/message'
import type { AssemblyInput, RepresentationChoice, RequestLayers } from './values.js'
import { adoptionDigest } from './internal.js'
import { buildModelInput } from './model-input.js'
import { prefixReason } from './assembly-coverage.js'
import { chainFor } from './chain.js'
export function assembledInput<P>(
  input: AssemblyInput<P>,
  prepared: StablePreparation,
  represented: Readonly<{ messages: readonly Message[]; choices: readonly RepresentationChoice[] }>,
): M.AssembledModelInput {
  const layers = layersOf(prepared)
  const { messages, choices } = represented
  return buildModelInput(input.selection, {
    ...chainFor(input, prefixReason(input, prepared, choices)),
    system: layers.systemPrompt,
    messages,
    tools: layers.toolDeclarations.direct,
    toolChoice: 'auto',
    source: {
      owner: 'request-context-contract',
      name: 'assembly',
      revision: '1',
      digest: adoptionDigest(input.identity.candidate),
    },
  })
}

// The history layer is the model view of the session log, in log order. Nothing outside the log
// enters a request, so a later request starts with an earlier one while the log only grows.
export function layersOf(
  prepared: Pick<StablePreparation, 'prompt' | 'declarations' | 'view'>,
): RequestLayers {
  return {
    systemPrompt: prepared.prompt.blocks,
    toolDeclarations: prepared.declarations,
    history: prepared.view.messages.map(row => row.message),
  }
}
