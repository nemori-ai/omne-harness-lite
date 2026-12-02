import type { Preparation } from '@omne-harness/agent-contract'
import { conclusionEvidence, type PassEffect } from './extension-chain.ts'

export function beforeModelCall(effect: PassEffect | null) {
  const conclusions = effect?.conclusions ?? []
  return {
    passages: conclusions.map(conclusion => conclusion.passage),
    alterations: conclusions
      .filter(conclusion => conclusion.output?.kind === 'rewrite')
      .map(conclusionEvidence),
    selection: effect?.model == null ? [] : [conclusionEvidence(effect.model)],
  }
}

export function preparedBy(effect: PassEffect | null, assembled: Preparation | null) {
  return effect !== null && 'preparation' in effect.subject ? effect.subject.preparation : assembled
}
