import { z } from 'zod'
import {
  ActionBasisSchema,
  CardRefSchema,
  ConsumerReceiptSchema,
  HitlIdentifierSchema,
  HitlTextSchema,
  InvalidationReasonSchema,
  OperationRefSchema,
  OriginSchema,
  QuestionSchema,
  ReplySchema,
  RevisionSchema,
  WaitRefSchema,
} from './values.ts'
import { AnsweredFromSchema } from './outside.ts'
import { decodeCommand, type CommandDecodeFailure } from './decode-command.ts'
export type { CommandDecodeFailure } from './decode-command.ts'

const envelope = { protocol: z.literal('hitl/1'), operation: OperationRefSchema }
export const RegisterRequestSchema = z
  .strictObject({
    ...envelope,
    origin: OriginSchema,
    questions: z.array(QuestionSchema).min(1).max(64).readonly(),
    displayContext: HitlTextSchema,
    actionBasis: ActionBasisSchema.optional(),
    preparationRef: HitlIdentifierSchema,
  })
  .refine(
    command =>
      new Set(command.questions.map(question => question.cardId)).size === command.questions.length,
    { message: 'Card identities must be unique within a request' },
  )
  .readonly()
export const SubmitReplySchema = z
  .strictObject({
    ...envelope,
    cardRef: CardRefSchema,
    expectedRevision: RevisionSchema,
    reply: ReplySchema,
    from: AnsweredFromSchema.optional(),
  })
  .readonly()
export const InvalidateWaitSchema = z
  .strictObject({
    ...envelope,
    waitRef: WaitRefSchema,
    terminalEvidenceRef: HitlIdentifierSchema,
    reason: InvalidationReasonSchema,
  })
  .readonly()
export const AcknowledgeDeliverySchema = z
  .strictObject({
    ...envelope,
    consumerReceipt: ConsumerReceiptSchema,
  })
  .readonly()
export const HitlCommandSchemas: {
  readonly [Method in HitlMethod]: z.ZodType<HitlCommands[Method]>
} = {
  registerRequest: RegisterRequestSchema,
  submitReply: SubmitReplySchema,
  invalidateWait: InvalidateWaitSchema,
  acknowledgeDelivery: AcknowledgeDeliverySchema,
}
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>
export type SubmitReply = z.infer<typeof SubmitReplySchema>
export type InvalidateWait = z.infer<typeof InvalidateWaitSchema>
export type AcknowledgeDelivery = z.infer<typeof AcknowledgeDeliverySchema>
export type HitlCommands = {
  registerRequest: RegisterRequest
  submitReply: SubmitReply
  invalidateWait: InvalidateWait
  acknowledgeDelivery: AcknowledgeDelivery
}
export type HitlMethod = keyof HitlCommands
export function decodeHitlCommand<Method extends HitlMethod>(
  method: Method,
  json: string,
): Readonly<{ kind: 'decoded'; command: HitlCommands[Method] }> | CommandDecodeFailure {
  return decodeCommand(HitlCommandSchemas[method], json)
}
