import {
  ACTION_ADMISSION_DECLARATION as DECLARATION,
  ACTION_ADMISSION_IMPLEMENTATION as IMPLEMENTATION,
  type Action,
  type Passage,
  type PassageId,
} from '@omne-harness/agent-contract'
import { agentEvidence } from './identities.ts'

export function freshChain(action: Action, id: PassageId): Passage {
  const input = agentEvidence(`${id}/input`, [action.original.callId, action.effectiveArguments])
  return {
    id,
    position: 'before_action',
    dimension: null,
    purpose: null,
    action: action.id,
    ordinal: 0,
    declaration: DECLARATION,
    implementation: IMPLEMENTATION,
    input,
    effective: input,
    operations: [],
    progress: { kind: 'requested', mode: { kind: 'fresh' } },
  }
}
