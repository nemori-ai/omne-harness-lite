import { z } from 'zod'
import type { SubmitForm } from './form.ts'
import type { CommandResult, HitlReadFailure } from './services.ts'
import {
  CardRefSchema,
  FormFieldNameSchema,
  OperationIdSchema,
  type CardRef,
  type OperationRef,
  type SecretDestination,
} from './values.ts'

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

/** Where the custody keeps one secret field of one submission. It carries the whole identity of the submission: two submissions never share a place. */
export type FormSecretKey = Readonly<{ card: CardRef; field: string; submission: OperationRef }>

/** The custody of the secret values of forms, as human intervention needs it. An assembly adapts a secret custody to it for one tenant. */
export interface FormSecretKeeper {
  /** Keeps the value at the key, over a value already there: a submission that comes again writes its one value again. */
  put(key: FormSecretKey, text: string): Promise<'written' | 'not-written' | 'unconfirmed'>
  take(
    key: FormSecretKey,
  ): Promise<Readonly<{ kind: 'secret'; text: string }> | 'absent' | 'unavailable'>
  remove(key: FormSecretKey): Promise<'removed' | 'absent' | 'unconfirmed'>
  held(): Promise<readonly FormSecretKey[] | 'unavailable'>
}

export type FormSecretRefusal =
  | 'undecided'
  | 'other-submission'
  | 'not-secret'
  | 'other-destination'
  | 'other-session'
  | 'work-ended'
export type FormSecretTaken =
  | Readonly<{ kind: 'secret'; text: string }>
  | Readonly<{ kind: 'refused'; reason: FormSecretRefusal }>
  | HitlReadFailure
export type FormSecretSweep =
  | Readonly<{ kind: 'swept'; removed: number; kept: number }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** Form cards with secret fields: the values go to the custody before the decision stands, and come out one way. */
export interface FormSecrets<Access> {
  submitForm(access: Access, command: SubmitForm): Promise<CommandResult<'submitReply'>>
  /** For a consumer the assembly trusts: the value the decided card refers to, while the work the card belongs to goes on. */
  takeFormSecret(
    access: Access,
    request: Readonly<{ ref: FormSecretRef; sessionRef: string; destination: SecretDestination }>,
  ): Promise<FormSecretTaken>
  sweepFormSecrets(access: Access): Promise<FormSecretSweep>
}
