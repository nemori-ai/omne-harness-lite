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
  formArguments,
  formSummary,
  type FormArguments,
  type FormFields,
  type FormState,
  type Remembered,
} from './ask-form.ts'
import {
  OPTION_LIMIT,
  TEXT_MAX,
  TITLE_MAX,
  codePoints,
  countFaults,
  fault,
  textFaults,
  textSchema,
  twice,
  validText,
  type Faults,
} from './ask-shape.ts'
import { argumentsReader, oneProblem, refused, type Problems } from './argument-check.ts'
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

const optionText = ({ description, diagram }: AskOptionInput) =>
  diagram === undefined ? description : `${description}\n\n${diagram}`

function optionFaults(
  option: AskOptionInput,
  at: string,
  labels: readonly string[],
  index: number,
) {
  const { label, description, diagram } = option
  const long = codePoints(optionText(option)) > TEXT_MAX
  return [
    ...textFaults(`${at}.label`, label, TITLE_MAX),
    ...twice(`${at}.label`, label, labels, index),
    ...textFaults(`${at}.description`, description, TEXT_MAX),
    ...(diagram === undefined ? [] : textFaults(`${at}.diagram`, diagram, TEXT_MAX)),
    ...(diagram !== undefined && long && validText(diagram, TEXT_MAX)
      ? fault(
          `${at}.diagram`,
          diagram,
          `it and the description together take at most ${String(TEXT_MAX)} characters`,
        )
      : []),
  ]
}
function questionFaults({ title, description, options }: AskQuestionInput, at: string): Faults {
  const labels = options.map(option => option.label)
  return [
    ...textFaults(`${at}.title`, title, TITLE_MAX),
    ...textFaults(`${at}.description`, description, TEXT_MAX),
    ...countFaults(`${at}.options`, options, OPTION_MIN, OPTION_LIMIT),
    ...options.flatMap((option, index) =>
      optionFaults(option, `${at}.options[${String(index)}]`, labels, index),
    ),
  ]
}
const questionCard = (question: AskQuestionInput, index: number): QuestionCard => ({
  cardId: `q${index + 1}`,
  kind: 'question',
  title: question.title,
  description: question.description,
  options: question.options.map((option, position) => ({
    id: `o${position + 1}`,
    label: option.label,
    description: optionText(option),
  })),
  declineConsequence: QUESTION_DECLINE,
  // An answer goes no further than this one question, so the person may give it from a chat too.
  answerableOutside: true,
})

function questionBatch({ questions: asked }: QuestionArguments): Outcome<AskBatch, Problems> {
  const faults = [
    ...countFaults('questions', asked, 1, CARD_LIMIT),
    ...asked.flatMap((question, index) => questionFaults(question, `questions[${String(index)}]`)),
  ]
  const [first, ...rest] = faults
  if (first !== undefined) return fail([first, ...rest])
  const cards = asked.map(questionCard)
  const questions = cards.map(card => ({
    cardId: card.cardId,
    title: card.title,
    options: card.options.map(option => ({ id: option.id, label: option.label })),
  }))
  return succeed({ cards, state: { questions } })
}

function formBatch(args: FormArguments, known: Remembered): Outcome<AskBatch, Problems> {
  const card = formCard(args)
  if ('failure' in card) return card
  const batch = formBatchOf(card.ok, known)
  return succeed({ cards: batch.cards, state: { form: batch.state } })
}

/** The cards one call hands to the person and what the call keeps of them, or every fault of the arguments. A form asks only for what was not remembered. */
export function askBatch(
  args: AskArguments,
  known: Remembered = NOTHING_REMEMBERED,
): Outcome<AskBatch, Problems> {
  const batch = args.command === 'form' ? formBatch(args, known) : questionBatch(args)
  if ('failure' in batch) return batch
  const request: DecisionRequest = { questions: batch.ok.cards }
  const bytes = encoder.encode(JSON.stringify(request)).byteLength
  return bytes > DECISION_REQUEST_MAX_BYTES ? fail(tooMuch(args, bytes)) : batch
}
export const tooMuch = ({ command }: AskArguments, bytes: number): Problems =>
  oneProblem(
    command === 'form' ? 'fields' : 'questions',
    `${String(bytes)} bytes`,
    `one card holds at most ${String(DECISION_REQUEST_MAX_BYTES)} bytes in all; ask for less, or in shorter words`,
  )

type QuestionFields = Readonly<{ questions: readonly AskQuestionInput[] }>
const shapes: Record<AskCommand, (value: unknown) => AskArguments> = {
  ask: value => ({ command: 'ask', questions: (value as QuestionFields).questions }),
  form: value => formArguments(value as FormFields),
}

const LIMITS = {
  maxBytes: DECISION_REQUEST_MAX_BYTES,
  maxDepth: 8,
  maxItems: 32_768,
  maxMembers: 16,
  maxStringLength: 2 * TEXT_MAX,
  maxNumberLength: 32,
}

export function askParameterCodec(command: AskCommand): ParameterCodec<AskArguments> {
  const read = argumentsReader(LIMITS, parameterSchemas[command], 'use fewer or shorter texts')
  return {
    adoption: askAdoption,
    parse(input) {
      const answer = read(input)
      if ('failure' in answer) return answer
      const args = shapes[command](answer.ok.plain)
      const batch = askBatch(args)
      return 'failure' in batch ? fail(refused(batch.failure)) : succeed(args)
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
