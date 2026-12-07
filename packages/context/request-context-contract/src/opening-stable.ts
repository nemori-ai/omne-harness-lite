import { declareTools } from './declare-tools.js'
import { layersOf } from './assembly-layers.js'
import type { OpeningInputs } from './input-read.js'
import { openingOf, type OpeningDerivation, type OpeningRequest } from './opening.js'
import type { RepresentationPolicyPort } from './ports.js'
import { assembleSystemPrompt } from './prompt.js'
import { project } from './projection.js'
import type { AssemblyFailure } from './values.js'

/** The three layers of a request to the live model: the system prompt, no tool, the model view of the history. */
export function openingStable<P>(
  read: OpeningInputs<P>,
  request: OpeningRequest,
  policy: RepresentationPolicyPort,
): OpeningDerivation | AssemblyFailure {
  const { evidence } = read.history
  const view = project(read.rows, evidence.epoch)
  const prompt = assembleSystemPrompt(
    read.prompt.promptContributions ?? { contributions: [], digest: '', generation: null },
    read.prompt.assembleContext,
  )
  if (prompt.kind === 'invalid')
    return { kind: 'invalid', field: `prompt.${prompt.name}`, reason: 'unsupported-format' }
  const layers = layersOf({ prompt, declarations: declareTools([]), view })
  return openingOf({
    request,
    history: { epoch: evidence.epoch, upper: evidence.upper, messages: view.messages },
    prompt: { blocks: layers.systemPrompt, sections: prompt.sections, digest: prompt.digest },
    policy,
  })
}
