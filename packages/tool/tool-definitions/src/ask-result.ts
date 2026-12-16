import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolDecision } from '@omne-harness/tool-contract'
import type { DecisionResponse } from '@omne-harness/human-intervention-tool'
import type { FormState } from './ask-form.ts'
import type { AskState, QuestionsState } from './ask-protocol.ts'

type Answer = DecisionResponse['answers'][number]
type Question = QuestionsState['questions'][number]
type FormAnswer = Extract<Answer, { kind: 'form' }>
type FieldValue = FormAnswer['fields'][number]['value']
type Field = FormState['fields'][number]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'

const keepsCards = (value: unknown, lists: readonly string[]) =>
  isRecord(value) &&
  isText(value['cardId']) &&
  isText(value['title']) &&
  lists.every(list => Array.isArray(value[list]))

export function readAskState(bytes: Uint8Array): Outcome<AskState, string> {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return fail('ask-state-unreadable')
  }
  if (!isRecord(value)) return fail('ask-state-unreadable')
  const { questions, form } = value
  const read = Array.isArray(questions)
    ? questions.every(question => keepsCards(question, ['options']))
    : keepsCards(form, ['fields', 'options'])
  return read ? succeed(value as AskState) : fail('ask-state-unreadable')
}

const quoted = (text: string) => JSON.stringify(text)
const MISMATCH = 'ask-response-mismatch'
const DECLINED = 'The person declined to reply.'

function questionLine(at: number, question: Question, answer: Answer): string | null {
  const head = `Q${at + 1} ${question.title}:`
  if (answer.kind === 'no-answer') return `${head} no answer (the person skipped this question)`
  if (answer.kind === 'text') return `${head} the person wrote: ${quoted(answer.text)}`
  if (answer.kind !== 'selection') return null
  const option = question.options.find(item => item.id === answer.optionId)
  return option === undefined ? null : `${head} selected ${quoted(option.label)}`
}

export const askClosedResult =
  'No selection was made: the question was closed before the person answered.'
export const formClosedResult =
  'The form was not filled in: it was closed before the person answered.'

export function answersOf(
  decision: ToolDecision<unknown>,
  count: number,
): readonly Answer[] | undefined {
  const answers =
    decision.kind === 'answer' && isRecord(decision.value) ? decision.value['answers'] : undefined
  return Array.isArray(answers) && answers.length === count && answers.every(isRecord)
    ? (answers as Answer[])
    : undefined
}

function questionsResult(
  state: QuestionsState,
  decision: ToolDecision<unknown>,
): Outcome<string, string> {
  if (decision.kind === 'no-answer') return succeed('The person did not answer any question.')
  const answers = answersOf(decision, state.questions.length)
  if (answers === undefined) return fail(MISMATCH)
  const lines = state.questions.map((question, at) => {
    const answer = answers[at]
    return answer?.cardId === question.cardId ? questionLine(at, question, answer) : null
  })
  return lines.includes(null) ? fail(MISMATCH) : succeed(lines.join('\n'))
}

const TOKEN_NOTE =
  'A value that starts with "secret-ref:" is a token. It stands for a value that you cannot read. Give the token to a command that takes a secret reference. The token is valid during this turn only.'
const NOT_FILLED = 'not filled'

function labelsOf(field: Field, ids: readonly string[]): string | null {
  const labels = ids.map(id => field.values.find(value => value.id === id)?.label)
  return labels.every(isText) ? labels.map(quoted).join(', ') : null
}

function valueText(field: Field, value: FieldValue): string | null {
  switch (value.kind) {
    case 'empty':
      return NOT_FILLED
    case 'text':
      return quoted(value.text)
    case 'number':
      return value.decimal
    case 'boolean':
      return String(value.value)
    case 'choice':
      return labelsOf(field, [value.id])
    case 'choices':
      return value.ids.length === 0 ? NOT_FILLED : labelsOf(field, value.ids)
    case 'secret':
      return value.reference
    default:
      return null
  }
}

function filled(form: FormState, answer: FormAnswer): Outcome<string, string> {
  const values = new Map(answer.fields.map(entry => [entry.name, entry.value]))
  const known = answer.fields.every(entry => form.fields.some(field => field.name === entry.name))
  if (values.size !== answer.fields.length || !known) return fail(MISMATCH)
  const lines = form.fields.map(field => {
    const text = valueText(field, values.get(field.name) ?? { kind: 'empty' })
    return text === null ? null : `${field.name} (${field.label}): ${text}`
  })
  if (lines.includes(null)) return fail(MISMATCH)
  const secret = answer.fields.some(entry => entry.value.kind === 'secret')
  return succeed([`Form ${form.title}:`, ...lines, ...(secret ? [TOKEN_NOTE] : [])].join('\n'))
}

function formResult(form: FormState, decision: ToolDecision<unknown>): Outcome<string, string> {
  if (decision.kind === 'no-answer') return succeed('The person did not fill in the form.')
  const [answer] = answersOf(decision, 1) ?? []
  if (answer?.cardId !== form.cardId) return fail(MISMATCH)
  const instead = `Form ${form.title}: the person did not fill in the form and`
  if (answer.kind === 'form')
    return Array.isArray(answer.fields) ? filled(form, answer) : fail(MISMATCH)
  if (answer.kind === 'text') return succeed(`${instead} wrote: ${quoted(answer.text)}`)
  const option =
    answer.kind === 'selection' ? form.options.find(item => item.id === answer.optionId) : undefined
  return option === undefined ? fail(MISMATCH) : succeed(`${instead} chose ${quoted(option.label)}`)
}

export function askResult(
  state: AskState,
  decision: ToolDecision<unknown>,
): Outcome<string, string> {
  if (decision.kind === 'declined') return succeed(DECLINED)
  return 'form' in state ? formResult(state.form, decision) : questionsResult(state, decision)
}
