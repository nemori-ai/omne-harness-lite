import { z } from 'zod'

export const HITL_COMMAND_MAX_BYTES = 262_144

function text(maxCodePoints: number) {
  return z
    .string()
    .min(1)
    .refine(value => value.isWellFormed() && [...value].length <= maxCodePoints)
}

export const HitlIdentifierSchema = text(256)
export const HitlTextSchema = text(8192)
const counter = z.string().regex(/^(0|[1-9][0-9]*)$/)
export const RevisionSchema = counter.brand<'HitlRevision'>()
export const ReceiverGenerationSchema = counter.brand<'HitlReceiverGeneration'>()
export const TenantRefSchema = HitlIdentifierSchema.brand<'HitlTenantRef'>()
export const RequestRefSchema = z
  .strictObject({
    tenantRef: TenantRefSchema,
    requestId: HitlIdentifierSchema.brand<'HitlRequestId'>(),
  })
  .readonly()
export const CardIdSchema = HitlIdentifierSchema.brand<'HitlCardId'>()
export const CardRefSchema = z
  .strictObject({
    request: RequestRefSchema,
    cardId: CardIdSchema,
  })
  .readonly()
export const OperationIdSchema = HitlIdentifierSchema.brand<'HitlOperationId'>()
export const OperationRefSchema = z
  .strictObject({
    tenantRef: TenantRefSchema,
    actorRef: HitlIdentifierSchema.brand<'HitlActorRef'>(),
    operationId: OperationIdSchema,
  })
  .readonly()
export const WaitRefSchema = z
  .strictObject({
    owner: HitlIdentifierSchema,
    waitId: HitlIdentifierSchema,
    incarnation: HitlIdentifierSchema,
    destination: HitlIdentifierSchema,
  })
  .readonly()
export const DecisionRefSchema = z
  .strictObject({
    card: CardRefSchema,
    decisionId: HitlIdentifierSchema.brand<'HitlDecisionId'>(),
    submission: OperationRefSchema,
  })
  .readonly()
export const FORM_FIELD_LIMIT = 32
export const FormFieldNameSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)
const plainValues = [
  z.strictObject({ kind: z.literal('text'), text: HitlTextSchema }),
  z.strictObject({
    kind: z.literal('number'),
    decimal: z
      .string()
      .max(64)
      .regex(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/),
  }),
  z.strictObject({ kind: z.literal('boolean'), value: z.boolean() }),
  z.strictObject({ kind: z.literal('choice'), id: HitlIdentifierSchema }),
  z.strictObject({
    kind: z.literal('choices'),
    ids: z.array(HitlIdentifierSchema).max(64).readonly(),
  }),
  z.strictObject({ kind: z.literal('empty') }),
] as const
export const FormInputSchema = z.discriminatedUnion('kind', plainValues).readonly()
export const FormAnswerSchema = z
  .discriminatedUnion('kind', [...plainValues, z.strictObject({ kind: z.literal('secret') })])
  .readonly()
const fieldsOf = <S extends z.ZodType>(value: S) =>
  z
    .array(z.strictObject({ name: FormFieldNameSchema, value }).readonly())
    .max(FORM_FIELD_LIMIT)
    .readonly()
const secretFields = z.array(FormFieldNameSchema).max(FORM_FIELD_LIMIT).readonly()
export const DecisionFormFieldsSchema = fieldsOf(
  z
    .discriminatedUnion('kind', [
      ...plainValues,
      z.strictObject({ kind: z.literal('secret'), reference: z.string().min(1).max(16_640) }),
    ])
    .readonly(),
)
export const ReplySchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('selection'), optionId: HitlIdentifierSchema }),
    z.strictObject({ kind: z.literal('text'), text: HitlTextSchema }),
    z.strictObject({ kind: z.literal('decline') }),
    z.strictObject({
      kind: z.literal('form'),
      fields: fieldsOf(FormAnswerSchema),
      secretFields,
      remember: z.boolean(),
    }),
  ])
  .readonly()
export const FormSubmissionSchema = z.strictObject({
  fields: fieldsOf(FormInputSchema),
  secretFields,
  remember: z.boolean(),
})
const option = z.strictObject({
  id: HitlIdentifierSchema,
  label: text(256),
  description: text(4096),
})
// A card keeps the role its issuer gives an option as given and never reads it. A tool asking a
// person through the decision contract gives none.
const cardOption = option.extend({ role: z.enum(['approve', 'reject']).optional() })
// A release card shows every option of the issuer; one it does not offer now cannot be answered.
// The issuer marks which options last beyond this call, so the card body groups them apart.
const releaseOption = cardOption.extend({ offered: z.boolean(), lasting: z.boolean() })
// What the lasting options of a release card are about: the gate, as it stood when the card was made.
const releaseGate = z.strictObject({
  capabilityId: HitlIdentifierSchema,
  enforcementKey: HitlIdentifierSchema,
  basis: HitlIdentifierSchema,
})
const bounded = (maxCodePoints: number) =>
  z.string().refine(value => value.isWellFormed() && [...value].length <= maxCodePoints)
export const HITL_RELEASE_DETAIL_MAX_BYTES = 32_768
const utf8 = (value: string) => new TextEncoder().encode(value).byteLength
const bytesOf = (value: unknown) => utf8(JSON.stringify(value))
const detailRow = z.strictObject({
  label: text(40),
  value: z.union([text(500), z.array(text(200)).min(1).max(12).readonly()]),
})
// What the issuer shows with a card, kept as given with no kind known; a release detail may say it could not be given.
const givenDetail = z.strictObject({
  state: z.literal('given'),
  rows: z.array(detailRow.readonly()).min(1).max(24).readonly(),
  typed: z
    .strictObject({
      kind: text(128),
      value: z.string().refine(value => value.isWellFormed() && utf8(value) <= 16_384),
    })
    .readonly()
    .optional(),
})
const withinDetailBytes = (detail: unknown) => bytesOf(detail) <= HITL_RELEASE_DETAIL_MAX_BYTES
export const CardDetailSchema = givenDetail.refine(withinDetailBytes).readonly()
export const ReleaseDetailSchema = z
  .discriminatedUnion('state', [givenDetail, z.strictObject({ state: z.literal('unavailable') })])
  .refine(withinDetailBytes)
  .readonly()
/** What whoever makes a card writes on it where it may be answered outside the application; left out, it may not. */
const outsideToo = { answerableOutside: z.literal(true).optional() }
const questionFields = {
  cardId: CardIdSchema,
  title: text(256),
  description: text(4096),
  declineConsequence: text(4096),
}
function uniqueOptions(question: Readonly<{ options: readonly Readonly<{ id: string }>[] }>) {
  return new Set(question.options.map(item => item.id)).size === question.options.length
}
const formField = z.strictObject({
  name: FormFieldNameSchema,
  label: text(256),
  description: bounded(1024),
  kind: z.enum(['text', 'number', 'boolean', 'choice', 'choices']),
  values: z
    .array(z.strictObject({ id: HitlIdentifierSchema, label: text(256) }).readonly())
    .max(64)
    .readonly(),
  required: z.boolean(),
  secret: z.boolean(),
})
export const SecretDestinationSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('browser-origin'), origin: text(2048) }),
  ])
  .readonly()
type FormField = z.infer<typeof formField>
const distinct = (items: readonly string[]) => new Set(items).size === items.length
const offersValues = (field: FormField) => field.kind === 'choice' || field.kind === 'choices'
function formShape({
  fields,
  destination,
}: Readonly<{ fields: readonly FormField[]; destination: unknown }>) {
  return (
    distinct(fields.map(field => field.name)) &&
    fields.every(
      field =>
        offersValues(field) === field.values.length > 0 &&
        distinct(field.values.map(value => value.id)),
    ) &&
    (destination !== null || fields.every(field => !field.secret))
  )
}
const formParts = {
  fields: z.array(formField.readonly()).min(1).max(FORM_FIELD_LIMIT).readonly(),
  destination: SecretDestinationSchema.nullable(),
}
const FORM_SHAPE =
  'A form needs distinct field names, values on choices only, and a destination for its secret fields'
export const QuestionSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...questionFields,
      ...outsideToo,
      kind: z.literal('question'),
      detail: CardDetailSchema.optional(),
      options: z.array(cardOption.readonly()).min(1).max(64).readonly(),
    }),
    z.strictObject({
      ...questionFields,
      kind: z.literal('extension'),
      options: z.array(cardOption.readonly()).max(64).readonly(),
    }),
    z.strictObject({
      ...questionFields,
      ...outsideToo,
      kind: z.literal('release'),
      target: z
        .strictObject({
          tool: HitlIdentifierSchema,
          command: HitlIdentifierSchema.nullable(),
          preview: bounded(256),
        })
        .readonly(),
      arguments: z
        .strictObject({ text: bounded(4096), truncated: z.boolean(), digest: HitlIdentifierSchema })
        .readonly(),
      origin: z
        .strictObject({
          session: HitlIdentifierSchema,
          agent: HitlIdentifierSchema,
          program: z.literal(true).optional(),
        })
        .readonly(),
      gateTitle: text(256),
      because: text(1024).optional(),
      gate: releaseGate.readonly().optional(),
      boundTarget: text(2048).optional(),
      detail: ReleaseDetailSchema.optional(),
      options: z.array(releaseOption.readonly()).min(1).max(64).readonly(),
    }),
    z
      .strictObject({
        ...questionFields,
        ...formParts,
        kind: z.literal('form'),
        remember: z.boolean(),
        options: z.array(cardOption.readonly()).max(64).readonly(),
      })
      .refine(formShape, { message: FORM_SHAPE }),
  ])
  .refine(uniqueOptions, { message: 'Option identities must be unique within a card' })
  .readonly()
const decisionFields = { ...questionFields, cardId: HitlIdentifierSchema }
export const DecisionQuestionSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({
      ...decisionFields,
      ...outsideToo,
      kind: z.literal('question'),
      detail: CardDetailSchema.optional(),
      options: z.array(option.readonly()).min(1).max(64).readonly(),
    }),
    z
      .strictObject({
        ...decisionFields,
        ...formParts,
        kind: z.literal('form'),
        remember: z.boolean(),
        options: z.array(option.readonly()).max(64).readonly(),
      })
      .refine(formShape, { message: FORM_SHAPE }),
  ])
  .refine(uniqueOptions, { message: 'Option identities must be unique within a card' })
  .readonly()
const originFields = {
  originRef: HitlIdentifierSchema,
  wait: WaitRefSchema,
  positionRef: HitlIdentifierSchema,
  adoptionRef: HitlIdentifierSchema,
  sessionRef: HitlIdentifierSchema.optional(),
  runRef: HitlIdentifierSchema.optional(),
}
export const OriginSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ ...originFields, kind: z.literal('tool'), toolCallRef: HitlIdentifierSchema }),
    z.strictObject({ ...originFields, kind: z.literal('agent-extension') }),
    z.strictObject({
      ...originFields,
      kind: z.literal('admission'),
      toolCallRef: HitlIdentifierSchema.optional(),
    }),
  ])
  .refine(origin => origin.runRef === undefined || origin.sessionRef !== undefined, {
    message: 'A run reference requires its session reference',
  })
  .brand<'HitlOrigin'>()
  .readonly()
export const ActionBasisSchema = z
  .strictObject({
    operation: OperationRefSchema,
    targetRef: HitlIdentifierSchema,
    effectiveArgumentsDigest: HitlIdentifierSchema,
    implementationRef: HitlIdentifierSchema,
    authorizationBasisRef: HitlIdentifierSchema,
  })
  .readonly()
export const InvalidationReasonSchema = z.enum([
  'cancelled',
  'archived',
  'origin-terminal',
  'continuity-lost',
])
export const ConsumerReceiptSchema = z
  .strictObject({
    decision: DecisionRefSchema,
    wait: WaitRefSchema,
    consumeOperationId: HitlIdentifierSchema,
    receiverGeneration: ReceiverGenerationSchema,
    outcome: z.enum(['accepted', 'superseded']),
    evidenceRef: HitlIdentifierSchema,
  })
  .readonly()

export type RequestRef = z.infer<typeof RequestRefSchema>
export type CardRef = z.infer<typeof CardRefSchema>
export type OperationRef = z.infer<typeof OperationRefSchema>
export type WaitRef = z.infer<typeof WaitRefSchema>
export type DecisionRef = z.infer<typeof DecisionRefSchema>
export type Reply = z.infer<typeof ReplySchema>
export type Question = z.infer<typeof QuestionSchema>
export type FormQuestion = Extract<Question, { kind: 'form' }>
export type CardDetail = z.infer<typeof CardDetailSchema>
export type FormReply = Extract<Reply, { kind: 'form' }>
export type FormInput = z.infer<typeof FormInputSchema>
export type FormAnswer = z.infer<typeof FormAnswerSchema>
export type FormSubmission = z.infer<typeof FormSubmissionSchema>
export type SecretDestination = z.infer<typeof SecretDestinationSchema>
export type DecisionQuestion = z.infer<typeof DecisionQuestionSchema>
export type Origin = z.infer<typeof OriginSchema>
export type ActionBasis = z.infer<typeof ActionBasisSchema>
export type ConsumerReceipt = z.infer<typeof ConsumerReceiptSchema>
export type Revision = z.infer<typeof RevisionSchema>
export type ReceiverGeneration = z.infer<typeof ReceiverGenerationSchema>
export type InvalidationReason = z.infer<typeof InvalidationReasonSchema>

export function sameCard(left: CardRef, right: CardRef): boolean {
  return (
    left.request.tenantRef === right.request.tenantRef &&
    left.request.requestId === right.request.requestId &&
    left.cardId === right.cardId
  )
}

export function nextRevision(revision: Revision): Revision {
  return RevisionSchema.parse((BigInt(revision) + 1n).toString())
}
