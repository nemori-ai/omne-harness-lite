import { z } from 'zod'
import {
  DecisionFormFieldsSchema,
  DecisionQuestionSchema,
  FORM_FIELD_LIMIT,
  HitlIdentifierSchema,
  HitlTextSchema,
} from './values.ts'

export const DECISION_CARD_LIMIT = 64

export const DecisionRequestSchema = z
  .strictObject({
    questions: z.array(DecisionQuestionSchema).min(1).max(DECISION_CARD_LIMIT).readonly(),
  })
  .readonly()
const answerOf = <S extends z.ZodRawShape>(shape: S) =>
  z.strictObject({ cardId: HitlIdentifierSchema, ...shape })
export const DecisionAnswerSchema = z
  .discriminatedUnion('kind', [
    answerOf({ kind: z.literal('selection'), optionId: HitlIdentifierSchema }),
    answerOf({ kind: z.literal('text'), text: HitlTextSchema }),
    answerOf({ kind: z.literal('no-answer') }),
    answerOf({ kind: z.literal('form'), fields: DecisionFormFieldsSchema, remember: z.boolean() }),
  ])
  .readonly()
export const DecisionResponseSchema = z
  .strictObject({
    answers: z.array(DecisionAnswerSchema).min(1).max(DECISION_CARD_LIMIT).readonly(),
  })
  .readonly()

export type DecisionRequest = z.infer<typeof DecisionRequestSchema>
export type DecisionAnswer = z.infer<typeof DecisionAnswerSchema>
export type DecisionResponse = z.infer<typeof DecisionResponseSchema>

const textOf = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength }) as const
const identifier = textOf(256)
const optionDocument = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'label', 'description'],
  properties: { id: identifier, label: textOf(256), description: textOf(4096) },
} as const
const detailRow = {
  type: 'object',
  additionalProperties: false,
  required: ['label', 'value'],
  properties: {
    label: textOf(40),
    value: {
      oneOf: [textOf(500), { type: 'array', minItems: 1, maxItems: 12, items: textOf(200) }],
    },
  },
} as const
const detailDocument = {
  type: 'object',
  additionalProperties: false,
  required: ['state', 'rows'],
  properties: {
    state: { const: 'given' },
    rows: { type: 'array', minItems: 1, maxItems: 24, items: detailRow },
    typed: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'value'],
      properties: { kind: textOf(128), value: { type: 'string', maxLength: 16_384 } },
    },
  },
} as const
const questionDocument = {
  type: 'object',
  additionalProperties: false,
  required: ['cardId', 'kind', 'title', 'description', 'options', 'declineConsequence'],
  properties: {
    cardId: identifier,
    kind: { const: 'question' },
    title: textOf(256),
    description: textOf(4096),
    detail: detailDocument,
    answerableOutside: { const: true },
    options: { type: 'array', minItems: 1, maxItems: 64, items: optionDocument },
    declineConsequence: textOf(4096),
  },
} as const
const closed = <P extends Readonly<Record<string, unknown>>>(properties: P) =>
  ({
    type: 'object',
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
  }) as const
const fieldName = { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' } as const
const formCardDocument = closed({
  cardId: identifier,
  kind: { const: 'form' },
  title: textOf(256),
  description: textOf(4096),
  fields: {
    type: 'array',
    minItems: 1,
    maxItems: FORM_FIELD_LIMIT,
    items: closed({
      name: fieldName,
      label: textOf(256),
      description: { type: 'string', maxLength: 1024 },
      kind: { enum: ['text', 'number', 'boolean', 'choice', 'choices'] },
      values: {
        type: 'array',
        maxItems: 64,
        items: closed({ id: identifier, label: textOf(256) }),
      },
      required: { type: 'boolean' },
      secret: { type: 'boolean' },
    }),
  },
  destination: {
    oneOf: [{ type: 'null' }, closed({ kind: { const: 'browser-origin' }, origin: textOf(2048) })],
  },
  remember: { type: 'boolean' },
  options: { type: 'array', maxItems: 64, items: optionDocument },
  declineConsequence: textOf(4096),
})
const fieldValue = <K extends string, P extends object>(kind: K, extra: P) =>
  closed({ kind: { const: kind }, ...extra })
const formFieldsDocument = {
  type: 'array',
  maxItems: FORM_FIELD_LIMIT,
  items: closed({
    name: fieldName,
    value: {
      oneOf: [
        fieldValue('text', { text: textOf(8192) }),
        fieldValue('number', {
          decimal: {
            type: 'string',
            maxLength: 64,
            pattern: '^-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?$',
          },
        }),
        fieldValue('boolean', { value: { type: 'boolean' } }),
        fieldValue('choice', { id: identifier }),
        fieldValue('choices', { ids: { type: 'array', maxItems: 64, items: identifier } }),
        fieldValue('secret', { reference: textOf(16_640) }),
        fieldValue('empty', {}),
      ],
    },
  }),
} as const
const answerDocument = <K extends string, P extends object>(kind: K, extra: P) =>
  ({
    type: 'object',
    additionalProperties: false,
    required: ['cardId', 'kind', ...Object.keys(extra)],
    properties: { cardId: identifier, kind: { const: kind }, ...extra },
  }) as const

/** The decision request as JSON Schema, for holders that validate bytes before they decode. */
export const decisionRequestDocument = {
  type: 'object',
  additionalProperties: false,
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      maxItems: DECISION_CARD_LIMIT,
      items: { oneOf: [questionDocument, formCardDocument] },
    },
  },
} as const

/** The decision response as JSON Schema. */
export const decisionResponseDocument = {
  type: 'object',
  additionalProperties: false,
  required: ['answers'],
  properties: {
    answers: {
      type: 'array',
      minItems: 1,
      maxItems: DECISION_CARD_LIMIT,
      items: {
        oneOf: [
          answerDocument('selection', { optionId: identifier }),
          answerDocument('text', { text: textOf(8192) }),
          answerDocument('no-answer', {}),
          answerDocument('form', { fields: formFieldsDocument, remember: { type: 'boolean' } }),
        ],
      },
    },
  },
} as const
