import { DecisionRequestSchema } from '@omne-harness/human-intervention'
import { DECISION_REQUEST_MAX_BYTES, hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ToolDecision } from '@omne-harness/tool-contract'

const LIMITS = {
  maxBytes: DECISION_REQUEST_MAX_BYTES,
  maxDepth: 16,
  maxItems: 4096,
  maxMembers: 64,
  maxStringLength: DECISION_REQUEST_MAX_BYTES,
  maxNumberLength: 32,
}

type Question = Readonly<{
  id: string
  title: string
  description: string
  choices: readonly Readonly<{ id: string; label: string }>[]
}>
type Answer =
  | Readonly<{ kind: 'choice'; id: string }>
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{ kind: 'none' }>
type Reply =
  | Readonly<{ kind: 'answered'; answers: ReadonlyMap<string, Answer> }>
  | Readonly<{ kind: 'declined' }>
  | Readonly<{ kind: 'no-answer' }>

// A request the wait would not take is not handed over: its schema is asked here, before the call parks on it.
function tree(value: unknown): JsonValue | undefined {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') return undefined
  const taken = DecisionRequestSchema.safeParse(JSON.parse(writeJsonText(read.value)))
  return taken.success ? read.value : undefined
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function answerOf(given: Readonly<Record<string, unknown>>): Answer | undefined {
  if (given['kind'] === 'selection' && typeof given['optionId'] === 'string')
    return { kind: 'choice', id: given['optionId'] }
  if (given['kind'] === 'text' && typeof given['text'] === 'string')
    return { kind: 'text', text: given['text'] }
  return given['kind'] === 'no-answer' ? { kind: 'none' } : undefined
}

/** Questions a tool has for a person as cards of human intervention, and the person's decision read back per card; `declineConsequence` says what a decline does to the call. */
export function personAsk(declineConsequence: string) {
  return {
    contract: hitlDecisionWait,
    request: (questions: readonly Question[]) =>
      tree({
        questions: questions.map(question => ({
          cardId: question.id,
          kind: 'question',
          title: question.title,
          description: question.description,
          options: question.choices.map(choice => ({ ...choice, description: choice.label })),
          declineConsequence,
        })),
      }),
    reply(decision: ToolDecision<unknown>): Reply | undefined {
      if (decision.kind === 'declined') return { kind: 'declined' }
      if (decision.kind === 'no-answer') return { kind: 'no-answer' }
      const given = isRecord(decision.value) ? decision.value['answers'] : undefined
      if (!Array.isArray(given)) return undefined
      const answers = new Map<string, Answer>()
      for (const item of given) {
        if (!isRecord(item) || typeof item['cardId'] !== 'string') return undefined
        const answer = answerOf(item)
        if (answer === undefined) return undefined
        answers.set(item['cardId'], answer)
      }
      return { kind: 'answered', answers }
    },
  }
}
