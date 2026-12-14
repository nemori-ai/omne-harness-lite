import { z } from 'zod'
import { CardRefSchema, FormFieldNameSchema, OperationIdSchema } from './values.ts'

/** One secret field of one submission of one form card: what a secret reference of a form points to. */
export const FormSecretRefSchema = z
  .strictObject({
    card: CardRefSchema,
    field: FormFieldNameSchema,
    submission: OperationIdSchema,
  })
  .readonly()
export type FormSecretRef = z.infer<typeof FormSecretRefSchema>

export function encodeFormSecretRef({ card, field, submission }: FormSecretRef): string {
  const parts = [card.request.tenantRef, card.request.requestId, card.cardId, field, submission]
  return Buffer.from(JSON.stringify(parts)).toString('base64url')
}

export function decodeFormSecretRef(body: string): FormSecretRef | undefined {
  let parts: unknown
  try {
    parts = JSON.parse(Buffer.from(body, 'base64url').toString())
  } catch {
    return undefined
  }
  if (!Array.isArray(parts) || parts.length !== 5) return undefined
  const [tenantRef, requestId, cardId, field, submission] = parts as readonly unknown[]
  const parsed = FormSecretRefSchema.safeParse({
    card: { request: { tenantRef, requestId }, cardId },
    field,
    submission,
  })
  return parsed.success ? parsed.data : undefined
}
