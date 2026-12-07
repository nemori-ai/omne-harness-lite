import { decodeWorkflowDefinition, type WorkflowDefinition } from '@omne-harness/agent-contract'
import type { JsonValue } from '@omne-harness/assets'
import { WORKFLOW_DEFINITION_RULES } from '@omne-harness/dispatch-tools'
import { oneHeld, type LoopLayers } from '../agent-loops/catalog.ts'

export const WORKFLOW_CATEGORY = 'WorkflowDefinition'

function decoded(body: JsonValue): WorkflowDefinition | undefined {
  const read = decodeWorkflowDefinition(WORKFLOW_DEFINITION_RULES, body)
  return 'ok' in read ? read.ok : undefined
}

/** The workflow definition of one name in force for these layers; null: none held. */
export const oneWorkflow = (layers: LoopLayers, name: string) =>
  oneHeld(layers, WORKFLOW_CATEGORY, name, decoded)

/** Of the names asked, the workflow definitions these layers hold and have not turned off; undefined while one cannot be read. */
export async function usableWorkflows(
  layers: LoopLayers,
  asked: readonly string[],
): Promise<readonly string[] | undefined> {
  const usable: string[] = []
  for (const name of asked) {
    const one = await oneWorkflow(layers, name)
    if (!('ok' in one)) return undefined
    if (one.ok?.kind === 'held') usable.push(name)
  }
  return usable
}
