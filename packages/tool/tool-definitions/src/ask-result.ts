import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolDecision } from '@omne-harness/tool-contract'
import type { DecisionResponse } from '@omne-harness/human-intervention-tool'
import type { FormState, RememberedValue } from './ask-form.ts'
import type { AskState, QuestionsState } from './ask-protocol.ts'

type Answer = DecisionResponse['answers'][number]
type Question = QuestionsState['questions'][number]
type FormAnswer = Extract<Answer, { kind: 'form' }>
type FieldValue = FormAnswer['fields'][number]['value']
type Field = FormState['fields'][number]

const UNREADABLE = 'what was asked could not be read back, so its answer is lost'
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
    return fail(UNREADABLE)
  }
  if (!isRecord(value)) return fail(UNREADABLE)
  const { questions, form } = value
  const read = Array.isArray(questions)
    ? questions.every(question => keepsCards(question, ['options']))
    : keepsCards(form, ['fields', 'options'])
  return read ? succeed(value as AskState) : fail(UNREADABLE)
}

const quoted = (text: string) => JSON.stringify(text)
const MISMATCH = 'the answer that came back does not fit what was asked, so it cannot be used'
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

const labelsAt = (field: Field, ids: readonly string[]) =>
  ids.map(id => field.values.find(value => value.id === id)?.label)

function labelsOf(field: Field, ids: readonly string[]): string | null {
  const labels = labelsAt(field, ids)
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

const line = (field: Field, text: string) => `${field.name} (${field.label}): ${text}`
const rememberedText = ({ value, secret }: RememberedValue) =>
  `${secret ? value : quoted(value)} (remembered)`
const receipt = (form: FormState, lines: readonly string[], secret: boolean) =>
  [`Form ${form.title}:`, ...lines, ...(secret ? [TOKEN_NOTE] : [])].join('\n')
const keepsSecret = (form: FormState) => form.fields.some(field => field.remembered?.secret)

function fieldLine(field: Field, value: FieldValue | undefined): string | null {
  if (field.remembered !== undefined) return line(field, rememberedText(field.remembered))
  const text = valueText(field, value ?? { kind: 'empty' })
  return text === null ? null : line(field, text)
}

/** One line per field in the order of the form, the remembered ones among those the person filled in. */
function filled(form: FormState, entries: FormAnswer['fields']): Outcome<string, string> {
  const values = new Map(entries.map(entry => [entry.name, entry.value]))
  const asked = new Set(form.fields.filter(field => !field.remembered).map(field => field.name))
  if (values.size !== entries.length || !entries.every(entry => asked.has(entry.name)))
    return fail(MISMATCH)
  const lines = form.fields.map(field => fieldLine(field, values.get(field.name)))
  if (!lines.every(isText)) return fail(MISMATCH)
  const secret = entries.some(entry => entry.value.kind === 'secret') || keepsSecret(form)
  return succeed(receipt(form, lines, secret))
}

/** The receipt of a form whose every field was remembered: no card was shown. */
export function rememberedResult(form: FormState): string {
  const lines = form.fields.flatMap(field =>
    field.remembered === undefined ? [] : [line(field, rememberedText(field.remembered))],
  )
  return receipt(form, lines, keepsSecret(form))
}

function formResult(form: FormState, decision: ToolDecision<unknown>): Outcome<string, string> {
  if (decision.kind === 'no-answer') return succeed('The person did not fill in the form.')
  const [answer] = answersOf(decision, 1) ?? []
  if (answer?.cardId !== form.cardId) return fail(MISMATCH)
  const instead = `Form ${form.title}: the person did not fill in the form and`
  if (answer.kind === 'form')
    return Array.isArray(answer.fields) ? filled(form, answer.fields) : fail(MISMATCH)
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

/** What a ticked form keeps, in the order of the form: a plain value as text, a secret one by its reference. */
export type ToRemember = readonly Readonly<{ name: string; secret: boolean; value: string }>[]

/** A filled-in value as the text a later form gives back; nothing for a value left empty. */
function plainText(field: Field, value: FieldValue): string | null {
  switch (value.kind) {
    case 'text':
      return value.text
    case 'number':
      return value.decimal
    case 'boolean':
      return String(value.value)
    case 'choice':
      return labelsAt(field, [value.id]).join(', ')
    case 'choices':
      return value.ids.length === 0 ? null : labelsAt(field, value.ids).join(', ')
    default:
      return null
  }
}

/** The values to remember when the person ticked remember on the form: only what they filled in. */
export function toRemember(
  form: FormState,
  decision: ToolDecision<unknown>,
): ToRemember | undefined {
  const [answer] = answersOf(decision, 1) ?? []
  if (answer?.kind !== 'form' || answer.remember !== true) return undefined
  const values = new Map(answer.fields.map(entry => [entry.name, entry.value]))
  return form.fields.flatMap((field): ToRemember => {
    const { name } = field
    const value = values.get(name)
    if (value?.kind === 'secret') return [{ name, secret: true, value: value.reference }]
    const text = value === undefined ? null : plainText(field, value)
    return text === null ? [] : [{ name, secret: false, value: text }]
  })
}

/** What the agent learns of keeping: which names a later form fills, and which it may ask for again. */
export function keptLines(kept: readonly string[], missed: readonly string[]): readonly string[] {
  return [
    ...(kept.length === 0
      ? []
      : [`Remembered for later forms that offer to remember: ${kept.join(', ')}.`]),
    ...(missed.length === 0
      ? []
      : [`Not remembered: ${missed.join(', ')}. A later form may ask for them again.`]),
  ]
}
