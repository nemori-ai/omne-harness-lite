import { evaluate, type Candidate, type Evaluation, type LayerInput } from '@omne-harness/assets'
import { isMaster, type DefinitionLookup } from './definition-mappings.ts'

export const absent = (reason: string): DefinitionLookup => ({ kind: 'absent', reason })
/** The name is held in force, and the version held under it cannot be used. */
export const unusable = (reason: string): DefinitionLookup => ({
  kind: 'absent',
  reason,
  held: true,
})
export const unavailable = (diagnostic: string): DefinitionLookup => ({
  kind: 'unavailable',
  diagnostic,
})

const NO_MASTER =
  'a workspace carries no master; leave type out and work can be handed to it, or publish it to start sessions with it'
const apart = ({ layer }: LayerInput): boolean => layer !== 'workspace'

/** A master has no part of a workspace: one held elsewhere keeps its name, and one a workspace carries is out. */
export async function chosenDefinition(
  inputs: readonly LayerInput[],
  name: string,
  read: (held: Candidate) => Promise<DefinitionLookup>,
): Promise<DefinitionLookup> {
  const readOf = (answer: Evaluation) =>
    answer.kind === 'winner'
      ? read(answer.candidate)
      : answer.kind === 'unavailable'
        ? unavailable(`the ${answer.layer} layer cannot be read`)
        : absent(`no definition is named ${name}`)
  const held = await readOf(evaluate({ layers: inputs.filter(apart), eligible: () => 'yes' }))
  if (inputs.every(apart) || isMaster(held) || held.kind === 'unavailable') return held
  const carried = async (out: readonly Candidate[]): Promise<DefinitionLookup> => {
    const answer = evaluate({
      layers: inputs,
      eligible: each => (out.includes(each) ? 'no' : 'yes'),
    })
    if (answer.kind === 'none' && out.length > 0)
      return unusable(`the definition ${name} is not used: ${NO_MASTER}`)
    const found = await readOf(answer)
    return answer.kind === 'winner' && isMaster(found) ? carried([...out, answer.candidate]) : found
  }
  return carried([])
}
