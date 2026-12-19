import type { DecisionQuestion } from '@omne-harness/human-intervention-tool'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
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

function shapeOfField(value: unknown, at: string): Shape<FormFieldInput> {
  const members = closedObject(value, at, {
    name: ['required', 'text'],
    label: ['required', 'text'],
    description: ['optional', 'text'],
    kind: ['optional', 'text'],
    values: ['optional', 'list'],
    required: ['optional', 'flag'],
    secret: ['optional', 'flag'],
  })
  if ('failure' in members) return members
  const { name, label, description, kind, values, required, secret } = members.ok
  const labels = eachOf((values ?? []) as readonly unknown[], (item, index) =>
    typeof item === 'string' ? succeed(item) : fail(invalidField(`${at}.values[${index}]`)),
  )
  if ('failure' in labels) return labels
  return succeed({
    name: name as string,
    label: label as string,
    description: (description ?? '') as string,
    kind: (kind ?? 'text') as string,
    values: labels.ok,
    required: required === true,
    secret: secret === true,
  })
}

function shapeOfWayOut(value: unknown, at: string): Shape<WayOutInput> {
  const members = closedObject(value, at, {
    label: ['required', 'text'],
    description: ['required', 'text'],
  })
  if ('failure' in members) return members
  return succeed({
    label: members.ok['label'] as string,
    description: members.ok['description'] as string,
  })
}

export function shapeOfForm(value: unknown): Shape<FormArguments> {
  const members = closedObject(value, '', {
    title: ['required', 'text'],
    description: ['required', 'text'],
    fields: ['required', 'list'],
    destination: ['optional', 'text'],
    options: ['optional', 'list'],
    remember: ['optional', 'flag'],
  })
  if ('failure' in members) return members
  const { title, description, destination, remember } = members.ok
  const fields = eachOf(members.ok['fields'] as readonly unknown[], (item, index) =>
    shapeOfField(item, `fields[${index}]`),
  )
  if ('failure' in fields) return fields
  const options = eachOf((members.ok['options'] ?? []) as readonly unknown[], (item, index) =>
    shapeOfWayOut(item, `options[${index}]`),
  )
  if ('failure' in options) return options
  return succeed({
    command: 'form',
    title: title as string,
    description: description as string,
    fields: fields.ok,
    destination: (destination ?? null) as string | null,
    options: options.ok,
    remember: remember === true,
  })
}

function valuesOf(
  kind: Field['kind'],
  labels: readonly string[],
  at: string,
): Outcome<Field['values'], string> {
  const offers = kind === 'choice' || kind === 'choices'
  if (offers ? labels.length === 0 || labels.length > VALUE_LIMIT : labels.length > 0)
    return fail(invalidField(at))
  const out = labels.findIndex(
    (label, index) => !validText(label, TITLE_MAX) || labels.indexOf(label) !== index,
  )
  return out === -1
    ? succeed(labels.map((label, index) => ({ id: `v${index + 1}`, label })))
    : fail(invalidField(`${at}[${out}]`))
}

function fieldOf(
  input: FormFieldInput,
  at: string,
  taken: ReadonlySet<string>,
): Outcome<Field, string> {
  const { name, label, description } = input
  if (!fieldNamed.test(name) || taken.has(name)) return fail(invalidField(`${at}.name`))
  if (!validText(label, TITLE_MAX)) return fail(invalidField(`${at}.label`))
  if (!description.isWellFormed() || codePoints(description) > FIELD_HELP_MAX)
    return fail(invalidField(`${at}.description`))
  const kind = fieldKinds.find(known => known === input.kind)
  if (kind === undefined) return fail(invalidField(`${at}.kind`))
  const values = valuesOf(kind, input.values, `${at}.values`)
  if ('failure' in values) return values
  const { required, secret } = input
  return succeed({ name, label, description, kind, values: values.ok, required, secret })
}

function fieldsOf(inputs: readonly FormFieldInput[]): Outcome<readonly Field[], string> {
  if (inputs.length === 0 || inputs.length > FIELD_LIMIT) return fail(invalidField('fields'))
  const taken = new Set<string>()
  return eachOf(inputs, (input, index) => {
    const field = fieldOf(input, `fields[${index}]`, taken)
    taken.add(input.name)
    return field
  })
}

/** The site is shown to the person and compared with a page later, so it is an origin as a browser writes it. */
function siteOf(text: string | null, needed: boolean): Outcome<FormCard['destination'], string> {
  if (text === null) return needed ? fail(invalidField('destination')) : succeed(null)
  const url = URL.canParse(text) ? new URL(text) : undefined
  const web = url !== undefined && (url.protocol === 'https:' || url.protocol === 'http:')
  return web && url.origin === text && codePoints(text) <= SITE_MAX
    ? succeed({ kind: 'browser-origin', origin: text })
    : fail(invalidField('destination'))
}

function waysOut(inputs: readonly WayOutInput[]): Outcome<FormCard['options'], string> {
  if (inputs.length > OPTION_LIMIT) return fail(invalidField('options'))
  const labels = inputs.map(input => input.label)
  return eachOf(inputs, ({ label, description }, index) => {
    const at = `options[${index}]`
    if (!validText(label, TITLE_MAX) || labels.indexOf(label) !== index)
      return fail(invalidField(`${at}.label`))
    if (!validText(description, TEXT_MAX)) return fail(invalidField(`${at}.description`))
    return succeed({ id: `o${index + 1}`, label, description })
  })
}

export function formCard(args: FormArguments): Outcome<FormCard, string> {
  if (!validText(args.title, TITLE_MAX)) return fail(invalidField('title'))
  if (!validText(args.description, TEXT_MAX)) return fail(invalidField('description'))
  const fields = fieldsOf(args.fields)
  if ('failure' in fields) return fields
  const destination = siteOf(
    args.destination,
    fields.ok.some(field => field.secret),
  )
  if ('failure' in destination) return destination
  const options = waysOut(args.options)
  if ('failure' in options) return options
  return succeed({
    cardId: 'f1',
    kind: 'form',
    title: args.title,
    description: args.description,
    fields: fields.ok,
    destination: destination.ok,
    remember: args.remember,
    options: options.ok,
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
