import type {
  HumanInterventionCardItem,
  HumanInterventionProtocol,
} from '@omne-harness/human-intervention-protocol'
import type { BodyOf } from '@omne-harness/sdk/core'

type Operations = HumanInterventionProtocol['operations']
type Question = HumanInterventionCardItem['card']['question']
type Parts<F> = Readonly<{ fields: F; secretFields: readonly string[]; remember: boolean }>

export type FormQuestion = Extract<Question, { kind: 'form' }>
export type FormField = FormQuestion['fields'][number]
/** A form as it is sent once, with its values. */
export type FormFilled = Parts<BodyOf<Operations['submit-form']>['fields']>
/** A sent form as the card keeps it and as it is asked about again: a mark stands in place of each secret value. */
export type FormKept = Parts<BodyOf<Operations['query-submit-form']>['fields']>
export type FieldInput = FormFilled['fields'][number]['value']

export type FormDraft = Readonly<{
  values: Readonly<Record<string, FieldInput>>
  secret: readonly string[]
  remember: boolean
}>
export type FormGap = Readonly<{ field: string; reason: 'required' | 'not-a-number' }>

export const EMPTY_FORM: FormDraft = { values: {}, secret: [], remember: false }

const DECIMAL = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/
const DECIMAL_MAX = 64

function standing(value: FieldInput | undefined): 'empty' | 'filled' | 'unfit' {
  switch (value?.kind) {
    case undefined:
    case 'empty':
      return 'empty'
    case 'text':
      return value.text === '' ? 'empty' : 'filled'
    case 'choices':
      return value.ids.length === 0 ? 'empty' : 'filled'
    case 'number': {
      if (value.decimal === '') return 'empty'
      return value.decimal.length <= DECIMAL_MAX && DECIMAL.test(value.decimal) ? 'filled' : 'unfit'
    }
    default:
      return 'filled'
  }
}

export function secretNames(question: FormQuestion, draft: FormDraft): readonly string[] {
  return question.fields
    .filter(field => field.secret || draft.secret.includes(field.name))
    .map(field => field.name)
}

export function formGaps(question: FormQuestion, draft: FormDraft): readonly FormGap[] {
  return question.fields.flatMap((field): FormGap[] => {
    const stands = standing(draft.values[field.name])
    if (stands === 'unfit') return [{ field: field.name, reason: 'not-a-number' }]
    return stands === 'empty' && field.required ? [{ field: field.name, reason: 'required' }] : []
  })
}

export function filledOf(question: FormQuestion, draft: FormDraft): FormFilled | null {
  if (formGaps(question, draft).length > 0) return null
  const fields = question.fields.flatMap(({ name }) => {
    const value = draft.values[name]
    return value !== undefined && standing(value) === 'filled' ? [{ name, value }] : []
  })
  if (fields.length === 0) return null
  return { fields, secretFields: secretNames(question, draft), remember: draft.remember }
}

export function keptOf(form: FormFilled): FormKept {
  const secret = new Set(form.secretFields)
  const fields = form.fields.map(entry =>
    secret.has(entry.name) ? { name: entry.name, value: { kind: 'secret' as const } } : entry,
  )
  return { ...form, fields }
}

export function withoutSecrets(question: FormQuestion, draft: FormDraft): FormDraft {
  const secret = new Set(secretNames(question, draft))
  const plain = Object.entries(draft.values).filter(([name]) => !secret.has(name))
  return { ...draft, values: Object.fromEntries(plain) }
}
