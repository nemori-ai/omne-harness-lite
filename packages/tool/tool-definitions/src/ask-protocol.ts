import { writeJsonText } from '@omne-harness/json-text'
import {
  DECISION_REQUEST_MAX_BYTES,
  type DecisionQuestion,
  type DecisionRequest,
} from '@omne-harness/human-intervention-tool'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { defineSchema, jsonSchemaDefinition } from '@omne-harness/schema-provider'
import { canonicalDigest } from '@omne-harness/tool'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
  type ToolValueSchema,
} from '@omne-harness/tool-contract/provider'
import {
  NOTHING_REMEMBERED,
  formBatchOf,
  formCard,
  formParameterDescriptions,
  formParameterSchema,
  formStateDocument,
  formSummary,
  shapeOfForm,
  type FormArguments,
  type FormState,
  type Remembered,
} from './ask-form.ts'
import {
  OPTION_LIMIT,
  TEXT_MAX,
  TITLE_MAX,
  closedObject,
  codePoints,
  eachOf,
  invalidField,
  textSchema,
  validText,
  type Shape,
} from './ask-shape.ts'
import { tree } from './protocol.ts'

export const askAdoption = describedAdoption({
  owner: '@omne-harness/tool-definitions',
  name: 'ask-protocol',
  revision: '4',
  changes:
    'ask and form. ask: one batch of question cards per call, a fixed decline consequence per card, answers in card order. form: one form card per call, a token in place of each secret value; a form may offer to remember, and then asks only for the fields not remembered before.',
})

export const askCommandNames = ['ask', 'form'] as const
export type AskCommand = (typeof askCommandNames)[number]

export type AskOptionInput = Readonly<{ label: string; description: string; diagram?: string }>
export type AskQuestionInput = Readonly<{
  title: string
  description: string
  options: readonly AskOptionInput[]
}>
type QuestionArguments = Readonly<{ command: 'ask'; questions: readonly AskQuestionInput[] }>
export type AskArguments = QuestionArguments | FormArguments

type QuestionCard = Extract<DecisionQuestion, { kind: 'question' }>
export type QuestionsState = Readonly<{
  questions: readonly Readonly<{
    cardId: string
    title: string
    options: readonly Readonly<{ id: string; label: string }>[]
  }>[]
}>
/** What a suspended call keeps to write its result: the questions of ask, or the one form. */
export type AskState = QuestionsState | Readonly<{ form: FormState }>
export type AskBatch = Readonly<{ cards: readonly DecisionQuestion[]; state: AskState }>

const CARD_LIMIT = 7
const OPTION_MIN = 2
export const ASK_STATE_MAX_BYTES = DECISION_REQUEST_MAX_BYTES

const QUESTION_DECLINE = '跳过此题，不作答'

const encoder = new TextEncoder()

function questionCard(
  question: AskQuestionInput,
  at: string,
  index: number,
): Outcome<QuestionCard, string> {
  if (!validText(question.title, TITLE_MAX)) return fail(invalidField(`${at}.title`))
  if (!validText(question.description, TEXT_MAX)) return fail(invalidField(`${at}.description`))
  if (question.options.length < OPTION_MIN || question.options.length > OPTION_LIMIT)
    return fail(invalidField(`${at}.options`))
  const labels = new Set<string>()
  const options: QuestionCard['options'][number][] = []
  for (const [position, option] of question.options.entries()) {
    const where = `${at}.options[${position}]`
    if (!validText(option.label, TITLE_MAX) || labels.has(option.label))
      return fail(invalidField(`${where}.label`))
    labels.add(option.label)
    if (!validText(option.description, TEXT_MAX)) return fail(invalidField(`${where}.description`))
    const description =
      option.diagram === undefined
        ? option.description
        : `${option.description}\n\n${option.diagram}`
    if (
      option.diagram !== undefined &&
      (!validText(option.diagram, TEXT_MAX) || codePoints(description) > TEXT_MAX)
    )
      return fail(invalidField(`${where}.diagram`))
    options.push({ id: `o${position + 1}`, label: option.label, description })
  }
  return succeed({
    cardId: `q${index + 1}`,
    kind: 'question',
    title: question.title,
    description: question.description,
    options,
    declineConsequence: QUESTION_DECLINE,
  })
}

function questionBatch(args: QuestionArguments): Outcome<AskBatch, string> {
  if (args.questions.length === 0 || args.questions.length > CARD_LIMIT)
    return fail(invalidField('questions'))
  const cards = eachOf(args.questions, (question, index) =>
    questionCard(question, `questions[${index}]`, index),
  )
  if ('failure' in cards) return cards
  const questions = cards.ok.map(card => ({
    cardId: card.cardId,
    title: card.title,
    options: card.options.map(option => ({ id: option.id, label: option.label })),
  }))
  return succeed({ cards: cards.ok, state: { questions } })
}

function formBatch(args: FormArguments, known: Remembered): Outcome<AskBatch, string> {
  const card = formCard(args)
  if ('failure' in card) return card
  const batch = formBatchOf(card.ok, known)
  return succeed({ cards: batch.cards, state: { form: batch.state } })
}

/** The cards one call hands to the person and what the call keeps of them, or why the arguments make no batch. A form asks only for what was not remembered. */
export function askBatch(
  args: AskArguments,
  known: Remembered = NOTHING_REMEMBERED,
): Outcome<AskBatch, string> {
  const batch = args.command === 'form' ? formBatch(args, known) : questionBatch(args)
  if ('failure' in batch) return batch
  const request: DecisionRequest = { questions: batch.ok.cards }
  return encoder.encode(JSON.stringify(request)).byteLength > DECISION_REQUEST_MAX_BYTES
    ? fail('request-too-large')
    : batch
}

function shapeOfOption(value: unknown, at: string): Shape<AskOptionInput> {
  const fields = closedObject(value, at, {
    label: ['required', 'text'],
    description: ['required', 'text'],
    diagram: ['optional', 'text'],
  })
  if ('failure' in fields) return fields
  const { label, description, diagram } = fields.ok
  return succeed({
    label: label as string,
    description: description as string,
    ...(diagram === undefined ? {} : { diagram: diagram as string }),
  })
}
function shapeOfQuestion(value: unknown, at: string): Shape<AskQuestionInput> {
  const fields = closedObject(value, at, {
    title: ['required', 'text'],
    description: ['required', 'text'],
    options: ['required', 'list'],
  })
  if ('failure' in fields) return fields
  const options = eachOf(fields.ok['options'] as readonly unknown[], (item, index) =>
    shapeOfOption(item, `${at}.options[${index}]`),
  )
  if ('failure' in options) return options
  return succeed({
    title: fields.ok['title'] as string,
    description: fields.ok['description'] as string,
    options: options.ok,
  })
}
function shapeOfQuestions(value: unknown): Shape<QuestionArguments> {
  const fields = closedObject(value, '', { questions: ['required', 'list'] })
  if ('failure' in fields) return fields
  const questions = eachOf(fields.ok['questions'] as readonly unknown[], (item, index) =>
    shapeOfQuestion(item, `questions[${index}]`),
  )
  return 'failure' in questions ? questions : succeed({ command: 'ask', questions: questions.ok })
}
const shapes: Record<AskCommand, (value: unknown) => Shape<AskArguments>> = {
  ask: shapeOfQuestions,
  form: shapeOfForm,
}

const json = createDefaultParameterCodec({
  maxBytes: DECISION_REQUEST_MAX_BYTES,
  maxDepth: 8,
  maxItems: 32_768,
  maxMembers: 16,
  maxStringLength: 2 * TEXT_MAX,
  maxNumberLength: 32,
})
if ('failure' in json) throw new TypeError(json.failure.reason)
const jsonCodec = json.ok

export function askParameterCodec(command: AskCommand): ParameterCodec<AskArguments> {
  return {
    adoption: askAdoption,
    parse(input) {
      const read = jsonCodec.parse(input)
      if ('failure' in read) return read
      const args = shapes[command](JSON.parse(writeJsonText(read.ok)))
      if ('failure' in args) return fail({ kind: 'invalid', reason: args.failure })
      const batch = askBatch(args.ok)
      return 'failure' in batch ? fail({ kind: 'invalid', reason: batch.failure }) : args
    },
  }
}

const parameterSchemas: Record<AskCommand, object> = {
  form: formParameterSchema,
  ask: {
    type: 'object',
    additionalProperties: false,
    required: ['questions'],
    properties: {
      questions: {
        type: 'array',
        minItems: 1,
        maxItems: CARD_LIMIT,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['title', 'description', 'options'],
          properties: {
            title: textSchema(TITLE_MAX),
            description: textSchema(TEXT_MAX),
            options: {
              type: 'array',
              minItems: OPTION_MIN,
              maxItems: OPTION_LIMIT,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['label', 'description'],
                properties: {
                  label: textSchema(TITLE_MAX),
                  description: textSchema(TEXT_MAX),
                  diagram: textSchema(TEXT_MAX),
                },
              },
            },
          },
        },
      },
    },
  },
}
const parameterDescriptions: Record<AskCommand, ParameterContract['descriptions']> = {
  form: formParameterDescriptions,
  ask: [
    {
      path: 'questions',
      text: 'All questions that you need now, from 1 to 7. Each question becomes one card.',
    },
    {
      path: 'questions[].title',
      text: 'The complete question, at most 256 characters. It must make sense without the conversation.',
    },
    {
      path: 'questions[].description',
      text: 'What you need to know, why, and what each choice changes, at most 4096 characters.',
    },
    {
      path: 'questions[].options',
      text: 'From 2 to 4 options. Labels must be different in one question. Put a recommended option first.',
    },
    {
      path: 'questions[].options[].label',
      text: 'A short label. Add "(Recommended)" to the one that you recommend.',
    },
    {
      path: 'questions[].options[].diagram',
      text: 'Optional text diagram that helps to compare options. It cannot replace the option text. The description and the diagram together are at most 4096 characters.',
    },
  ],
}
const commandSummaries: Record<AskCommand, string> = {
  ask: 'Ask 1 to 7 self-contained multiple-choice questions (2 to 4 distinct options each; put any recommended option first with "(Recommended)") and wait for the answers.',
  form: formSummary,
}

export type AskCommandEntry = Readonly<{
  name: AskCommand
  summary: string
  parameters: ParameterContract
  codec: ParameterCodec<AskArguments>
}>

export function askCommand(name: AskCommand): AskCommandEntry {
  return {
    name,
    summary: commandSummaries[name],
    parameters: {
      vocabulary: askAdoption,
      schema: tree(parameterSchemas[name]),
      descriptions: parameterDescriptions[name],
    },
    codec: askParameterCodec(name),
  }
}

const idSchema = textSchema(TITLE_MAX)
const questionsStateDocument = {
  type: 'object',
  additionalProperties: false,
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      maxItems: CARD_LIMIT,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['cardId', 'title', 'options'],
        properties: {
          cardId: idSchema,
          title: textSchema(TITLE_MAX),
          options: {
            type: 'array',
            minItems: OPTION_MIN,
            maxItems: OPTION_LIMIT,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'label'],
              properties: { id: idSchema, label: textSchema(TITLE_MAX) },
            },
          },
        },
      },
    },
  },
}
const stateDocument = { oneOf: [questionsStateDocument, formStateDocument] }
const stateName = { id: '@omne-harness/tool-definitions/ask/state', revision: '4' }

export const askStateSchema: ToolValueSchema<AskState> = {
  identity: { ...stateName, digest: canonicalDigest({ ...stateName, document: stateDocument }) },
  maxBytes: ASK_STATE_MAX_BYTES,
  ref: defineSchema<AskState>({
    id: stateName.id,
    load: async () =>
      jsonSchemaDefinition<AskState>({ document: stateDocument, numbers: 'exact-or-reject' }),
  }),
}
export const askStateAdoption = describedAdoption({
  owner: '@omne-harness/tool-definitions',
  name: 'ask-state-json',
  revision: '1',
  changes: 'The Ask state as UTF-8 JSON text.',
})
