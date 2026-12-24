import type { DecisionQuestion } from '@omne-harness/human-intervention-tool'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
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
  type Faults,
} from './ask-shape.ts'
import type { Problems } from './argument-check.ts'

export type FormCard = Extract<DecisionQuestion, { kind: 'form' }>
type Field = FormCard['fields'][number]
type Choice = Readonly<{ id: string; label: string }>

export type FormFieldInput = Readonly<{
  name: string
  label: string
  description: string
  kind: string
  values: readonly string[]
  required: boolean
  secret: boolean
}>
export type WayOutInput = Readonly<{ label: string; description: string }>
export type FormArguments = Readonly<{
  command: 'form'
  title: string
  description: string
  fields: readonly FormFieldInput[]
  destination: string | null
  options: readonly WayOutInput[]
  remember: boolean
}>

/** A value remembered before: a secret one stands as its reference, which is the only text the agent gets. */
export type RememberedValue = Readonly<{ value: string; secret: boolean }>
export type FormState = Readonly<{
  cardId: string
  title: string
  destination: string | null
  fields: readonly Readonly<{
    name: string
    label: string
    values: readonly Choice[]
    remembered?: RememberedValue
  }>[]
  options: readonly Choice[]
}>
/** What was remembered before, by field name: plain answers of the tenant, and secret ones for the destination. */
export type Remembered = Readonly<{
  plain: ReadonlyMap<string, string>
  secret: ReadonlyMap<string, string>
}>
export const NOTHING_REMEMBERED: Remembered = { plain: new Map(), secret: new Map() }

const FIELD_LIMIT = 32
const VALUE_LIMIT = 64
const FIELD_NAME = '^[a-z][a-z0-9_]{0,63}$'
const fieldNamed = new RegExp(FIELD_NAME)
const FIELD_HELP_MAX = 1024
const SITE_MAX = 2048
const fieldKinds = ['text', 'number', 'boolean', 'choice', 'choices'] as const
const FORM_DECLINE = '不填这张表'

type FieldFields = Pick<FormFieldInput, 'name' | 'label'> & Partial<FormFieldInput>
export type FormFields = Pick<FormArguments, 'title' | 'description'> &
  Readonly<{
    fields: readonly FieldFields[]
    destination?: string
    options?: readonly WayOutInput[]
    remember?: boolean
  }>

export const formArguments = (given: FormFields): FormArguments => ({
  command: 'form',
  title: given.title,
  description: given.description,
  fields: given.fields.map(field => ({
    description: '',
    kind: 'text',
    values: [],
    required: false,
    secret: false,
    ...field,
  })),
  destination: given.destination ?? null,
  options: given.options ?? [],
  remember: given.remember === true,
})

const offers = (kind: string) => kind === 'choice' || kind === 'choices'

function fieldFaults(input: FormFieldInput, at: string, names: readonly string[], index: number) {
  const { name, label, description, kind, values } = input
  const help = codePoints(description)
  return [
    ...(fieldNamed.test(name)
      ? []
      : fault(
          `${at}.name`,
          name,
          'it takes a lowercase letter, then lowercase letters, digits or _, at most 64',
        )),
    ...twice(`${at}.name`, name, names, index),
    ...textFaults(`${at}.label`, label, TITLE_MAX),
    ...(description.isWellFormed() && help <= FIELD_HELP_MAX
      ? []
      : fault(
          `${at}.description`,
          description,
          `it takes at most ${String(FIELD_HELP_MAX)} characters`,
        )),
    ...(fieldKinds.some(known => known === kind)
      ? []
      : fault(`${at}.kind`, kind, `it takes one of ${fieldKinds.join(', ')}`)),
    ...countFaults(`${at}.values`, values, offers(kind) ? 1 : 0, offers(kind) ? VALUE_LIMIT : 0),
    ...values.flatMap((value, position) => {
      const where = `${at}.values[${String(position)}]`
      return [...textFaults(where, value, TITLE_MAX), ...twice(where, value, values, position)]
    }),
  ]
}

/** The site is shown to the person and compared with a page later, so it is an origin as a browser writes it. */
function siteFaults(text: string | null, needed: boolean): Faults {
  if (text === null)
    return needed
      ? [
          {
            at: 'destination',
            got: null,
            takes: 'it is missing; a form with a secret field names the website it is for',
          },
        ]
      : []
  const url = URL.canParse(text) ? new URL(text) : undefined
  const web = url !== undefined && (url.protocol === 'https:' || url.protocol === 'http:')
  if (web && url.origin === text && codePoints(text) <= SITE_MAX) return []
  const meant = web ? `, here ${url.origin}` : ', such as https://example.com'
  return fault(
    'destination',
    text,
    `it takes the origin of a website, with no path or slash after it${meant}`,
  )
}

function formFaults({ title, description, fields, destination, options }: FormArguments): Faults {
  const names = fields.map(field => field.name)
  const labels = options.map(option => option.label)
  return [
    ...textFaults('title', title, TITLE_MAX),
    ...textFaults('description', description, TEXT_MAX),
    ...countFaults('fields', fields, 1, FIELD_LIMIT),
    ...fields.flatMap((field, index) =>
      fieldFaults(field, `fields[${String(index)}]`, names, index),
    ),
    ...siteFaults(
      destination,
      fields.some(field => field.secret),
    ),
    ...countFaults('options', options, 0, OPTION_LIMIT),
    ...options.flatMap((option, index) => {
      const at = `options[${String(index)}]`
      return [
        ...textFaults(`${at}.label`, option.label, TITLE_MAX),
        ...twice(`${at}.label`, option.label, labels, index),
        ...textFaults(`${at}.description`, option.description, TEXT_MAX),
      ]
    }),
  ]
}

const cardField = ({ values, kind, ...field }: FormFieldInput): Field => ({
  ...field,
  kind: kind as Field['kind'],
  values: values.map((label, index) => ({ id: `v${index + 1}`, label })),
})

export function formCard(args: FormArguments): Outcome<FormCard, Problems> {
  const [first, ...rest] = formFaults(args)
  if (first !== undefined) return fail([first, ...rest])
  return succeed({
    cardId: 'f1',
    kind: 'form',
    title: args.title,
    description: args.description,
    fields: args.fields.map(cardField),
    destination:
      args.destination === null ? null : { kind: 'browser-origin', origin: args.destination },
    remember: args.remember,
    options: args.options.map(({ label, description }, index) => ({
      id: `o${index + 1}`,
      label,
      description,
    })),
    declineConsequence: FORM_DECLINE,
  })
}

/** A secret value remembered for the site comes first; a field the agent keeps secret takes no plain value. */
function rememberedOf(field: Field, known: Remembered): RememberedValue | undefined {
  const reference = known.secret.get(field.name)
  if (reference !== undefined) return { value: reference, secret: true }
  const text = field.secret ? undefined : known.plain.get(field.name)
  return text === undefined ? undefined : { value: text, secret: false }
}

/** The card asks only for what was not remembered, and no card is left when everything was. */
export function formBatchOf(
  card: FormCard,
  known: Remembered,
): Readonly<{ cards: readonly FormCard[]; state: FormState }> {
  const fields = card.fields.map(field => ({ field, remembered: rememberedOf(field, known) }))
  const asked = fields.filter(each => each.remembered === undefined).map(each => each.field)
  return {
    cards: asked.length === 0 ? [] : [{ ...card, fields: asked }],
    state: {
      cardId: card.cardId,
      title: card.title,
      destination: card.destination?.origin ?? null,
      fields: fields.map(({ field: { name, label, values }, remembered }) =>
        remembered === undefined ? { name, label, values } : { name, label, values, remembered },
      ),
      options: card.options.map(({ id, label }) => ({ id, label })),
    },
  }
}

const closed = (required: readonly string[], properties: object) => ({
  type: 'object',
  additionalProperties: false,
  required,
  properties,
})
const fieldName = { type: 'string', pattern: FIELD_NAME }
/** The tenant setting of remembered plain answers: text by field name. Settings take no pattern, so a name that no field can have is kept and never used. */
export const rememberedAnswersSchema = { type: 'object', additionalProperties: { type: 'string' } }

export const formParameterSchema = closed(['title', 'description', 'fields'], {
  title: textSchema(TITLE_MAX),
  description: textSchema(TEXT_MAX),
  fields: {
    type: 'array',
    minItems: 1,
    maxItems: FIELD_LIMIT,
    items: closed(['name', 'label'], {
      name: fieldName,
      label: textSchema(TITLE_MAX),
      description: { type: 'string', maxLength: FIELD_HELP_MAX },
      kind: { enum: fieldKinds },
      values: { type: 'array', maxItems: VALUE_LIMIT, items: textSchema(TITLE_MAX) },
      required: { type: 'boolean' },
      secret: { type: 'boolean' },
    }),
  },
  destination: textSchema(SITE_MAX),
  options: {
    type: 'array',
    maxItems: OPTION_LIMIT,
    items: closed(['label', 'description'], {
      label: textSchema(TITLE_MAX),
      description: textSchema(TEXT_MAX),
    }),
  },
  remember: { type: 'boolean' },
})

export const formParameterDescriptions: ParameterContract['descriptions'] = [
  {
    path: 'title',
    text: 'What the form is for, at most 256 characters. It must make sense without the conversation.',
  },
  {
    path: 'description',
    text: 'Why you need these values and what you will do with them, at most 4096 characters.',
  },
  {
    path: 'fields',
    text: 'From 1 to 32 fields, in the order in which the person fills them in. List only values that you will use.',
  },
  {
    path: 'fields[].name',
    text: 'The name of the field in the result: a lowercase letter, then lowercase letters, digits or "_", at most 64 characters. Names must be different in one form.',
  },
  {
    path: 'fields[].label',
    text: 'What the person reads next to the field, at most 256 characters.',
  },
  {
    path: 'fields[].description',
    text: 'Optional help for the person, at most 1024 characters.',
  },
  {
    path: 'fields[].kind',
    text: 'text (default), number, boolean, choice (one of values) or choices (some of values).',
  },
  {
    path: 'fields[].values',
    text: 'From 1 to 64 labels to pick from, for choice and choices only. Labels must be different in one field.',
  },
  {
    path: 'fields[].required',
    text: 'true when the form cannot be submitted without this field. Default false.',
  },
  {
    path: 'fields[].secret',
    text: 'true for a value that you must not read, such as a password. The result has a token in place of the value. Default false. The person can make any field secret.',
  },
  {
    path: 'destination',
    text: 'The origin of the website where the secret values will be typed in, such as "https://example.com". Necessary when a field is secret. The person sees it on the form.',
  },
  {
    path: 'options',
    text: 'Optional. At most 4 other ways out that the person can take in place of the form. Each has a short label and one sentence about its effect.',
  },
  {
    path: 'remember',
    text: 'true to let the person remember what they fill in, for values asked again and again such as an address. The fields remembered before are then filled without asking, and no card is shown when all are known. Default false: every field is asked.',
  },
]

export const formSummary =
  'Ask the person to fill in a form of 1 to 32 fields and wait for it (fields with secret=true return a secret-ref: token and require destination set to the target website origin, e.g. "https://example.com").'

const choices = (max: number) => ({
  type: 'array',
  maxItems: max,
  items: closed(['id', 'label'], { id: textSchema(TITLE_MAX), label: textSchema(TITLE_MAX) }),
})
export const formStateDocument = closed(['form'], {
  form: closed(['cardId', 'title', 'destination', 'fields', 'options'], {
    cardId: textSchema(TITLE_MAX),
    title: textSchema(TITLE_MAX),
    destination: { anyOf: [textSchema(SITE_MAX), { type: 'null' }] },
    fields: {
      type: 'array',
      minItems: 1,
      maxItems: FIELD_LIMIT,
      items: closed(['name', 'label', 'values'], {
        name: fieldName,
        label: textSchema(TITLE_MAX),
        values: choices(VALUE_LIMIT),
        remembered: closed(['value', 'secret'], {
          value: { type: 'string' },
          secret: { type: 'boolean' },
        }),
      }),
    },
    options: choices(OPTION_LIMIT),
  }),
})
