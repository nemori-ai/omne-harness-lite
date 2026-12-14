import { z } from 'zod'
import {
  CardRefSchema,
  FormSubmissionSchema,
  OperationRefSchema,
  RevisionSchema,
  type FormAnswer,
  type FormInput,
  type FormQuestion,
  type FormReply,
  type Question,
} from './values.ts'

export type FormRejection =
  | 'not-a-form'
  | 'unknown-field'
  | 'missing-required'
  | 'wrong-kind'
  | 'secret-removed'
  | 'secret-in-plain'
  | 'remember-not-offered'

/** A person's submission of a form card. It carries secret values in the clear and is never committed as it is. */
export const SubmitFormSchema = z
  .strictObject({
    protocol: z.literal('hitl/1'),
    operation: OperationRefSchema,
    cardRef: CardRefSchema,
    expectedRevision: RevisionSchema,
    ...FormSubmissionSchema.shape,
  })
  .readonly()
export type SubmitForm = z.infer<typeof SubmitFormSchema>
export type FormSecretValue = Readonly<{ field: string; text: string }>
export type FormPlan =
  | Readonly<{ kind: 'planned'; reply: FormReply; secrets: readonly FormSecretValue[] }>
  | Readonly<{ kind: 'invalid-input'; reason: FormRejection }>

type Field = FormQuestion['fields'][number]
type Filled<Entry> = Exclude<Entry, Readonly<{ kind: 'empty' }>>
type Value = Filled<FormInput>
const EMPTY = { kind: 'empty' } as const
const distinct = (items: readonly string[]) => new Set(items).size === items.length
const offered = (field: Field, id: string) => field.values.some(value => value.id === id)

function fits(field: Field, value: Filled<FormAnswer>): boolean {
  if (value.kind !== field.kind) return false
  if (value.kind === 'choice') return offered(field, value.id)
  if (value.kind === 'choices')
    return distinct(value.ids) && value.ids.every(id => offered(field, id))
  return true
}

const noneChosen = (value: FormAnswer) => value.kind === 'choices' && value.ids.length === 0

function checkAnswer(field: Field, value: FormAnswer, secret: boolean): FormRejection | undefined {
  if (value.kind === 'empty' || noneChosen(value))
    return field.required ? 'missing-required' : undefined
  if (secret) return value.kind === 'secret' ? undefined : 'secret-in-plain'
  return fits(field, value) ? undefined : 'wrong-kind'
}

function fieldSetRejection(question: FormQuestion, reply: FormReply): FormRejection | undefined {
  const names = new Set(question.fields.map(field => field.name))
  const answered = reply.fields.map(entry => entry.name)
  const known = (name: string) => names.has(name)
  if (!distinct(answered) || !answered.every(known) || !reply.secretFields.every(known))
    return 'unknown-field'
  const secret = new Set(reply.secretFields)
  return question.fields.some(field => field.secret && !secret.has(field.name))
    ? 'secret-removed'
    : undefined
}

function answerRejection(question: FormQuestion, reply: FormReply): FormRejection | undefined {
  const secret = new Set(reply.secretFields)
  const values = new Map(reply.fields.map(entry => [entry.name, entry.value]))
  return question.fields
    .map(field => checkAnswer(field, values.get(field.name) ?? EMPTY, secret.has(field.name)))
    .find(rejection => rejection !== undefined)
}

export function checkFormReply(question: Question, reply: FormReply): FormRejection | undefined {
  if (question.kind !== 'form') return 'not-a-form'
  if (reply.remember && !question.remember) return 'remember-not-offered'
  return fieldSetRejection(question, reply) ?? answerRejection(question, reply)
}

function secretText(value: Value): string {
  switch (value.kind) {
    case 'text':
      return value.text
    case 'number':
      return value.decimal
    case 'boolean':
      return String(value.value)
    case 'choice':
      return value.id
    case 'choices':
      return JSON.stringify(value.ids)
  }
}

type Submitted = Pick<SubmitForm, 'fields' | 'secretFields' | 'remember'>
type Taken = Readonly<{ field: Field; value: Value }>

function secretInputs(question: FormQuestion, submission: Submitted): readonly Taken[] {
  const secret = new Set(submission.secretFields)
  const inputs = new Map(submission.fields.map(entry => [entry.name, entry.value]))
  return question.fields.flatMap(field => {
    const value = inputs.get(field.name)
    return secret.has(field.name) && value !== undefined && value.kind !== 'empty'
      ? [{ field, value }]
      : []
  })
}

function withoutSecrets(submission: Submitted): FormReply {
  const secret = new Set(submission.secretFields)
  return {
    kind: 'form',
    fields: submission.fields.map(entry =>
      secret.has(entry.name) && entry.value.kind !== 'empty'
        ? { name: entry.name, value: { kind: 'secret' } }
        : entry,
    ),
    secretFields: submission.secretFields,
    remember: submission.remember,
  }
}

/** Splits a submission into the reply the card keeps, which has no secret value, and the values for the custody. */
export function planForm(question: Question, submission: Submitted): FormPlan {
  if (question.kind !== 'form') return { kind: 'invalid-input', reason: 'not-a-form' }
  const taken = secretInputs(question, submission)
  const reply = withoutSecrets(submission)
  const rejection =
    checkFormReply(question, reply) ??
    (taken.every(({ field, value }) => fits(field, value)) ? undefined : 'wrong-kind')
  if (rejection !== undefined) return { kind: 'invalid-input', reason: rejection }
  return {
    kind: 'planned',
    reply,
    secrets: taken.map(({ field, value }) => ({ field: field.name, text: secretText(value) })),
  }
}
