import type { DecisionsRecord } from '@omne-harness/pi-ai-transport/family-kit'

export const JEV_OWNER = '@omne-harness/pi-ai-jev'

const EVIDENCE =
  'OpenRouter decisions interface (alpha), text or JSON material and named questions; no question limit is stated for Jev. Carried over from the transport list of decision models on 2026-11-26, not measured again.'

const MEASURED =
  'OpenRouter decisions interface (alpha), text or JSON material and named questions; no question limit is stated for Jev. Asked 212 questions of an action review three times each on 2026-12-31 over the route typesafe/zdr alone, which OpenRouter lists as keeping nothing; a route that does not exist answers 404, so naming one holds.'

function jev(
  model: string,
  evidence = EVIDENCE,
  only?: DecisionsRecord['decisions']['only'],
): DecisionsRecord {
  return {
    name: model,
    revision: '1',
    route: { provider: 'openrouter', model },
    status: 'current',
    decisions: { maxQuestions: null, ...(only === undefined ? {} : { only }) },
    profile: { input: ['text'], output: ['text'], evidence },
  }
}

export const JEV_RECORDS: readonly DecisionsRecord[] = [
  jev('typesafe/jev-1.13'),
  jev('typesafe/jev-1.14'),
  jev('typesafe/jev-1.16', MEASURED, ['typesafe/zdr']),
]
