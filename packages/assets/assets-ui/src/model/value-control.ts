import type { JsonValue } from '@omne-harness/json-text'

/** The name and one line a schema gives a value it allows, by JSON Schema's `oneOf` of `const` with `title`. */
export type ValueName = Readonly<{ title: string; description: string | null }>

export type ValueControl =
  | Readonly<{ kind: 'pick'; values: readonly string[]; names?: ReadonlyMap<string, ValueName> }>
  | Readonly<{ kind: 'text' }>
  | Readonly<{ kind: 'switch' }>
  | Readonly<{ kind: 'number' }>
  | Readonly<{ kind: 'none' }>

const NONE: ValueControl = { kind: 'none' }

export function controlOf(schema: JsonValue): ValueControl {
  if (schema.kind !== 'object') return NONE
  const field = (key: string) => schema.entries.find(entry => entry.key === key)?.value
  const choices = field('enum')
  if (choices !== undefined) return pickOf(choices)
  const named = field('oneOf')
  if (named !== undefined) return namedPickOf(named)
  const type = field('type')
  if (type?.kind !== 'string') return NONE
  if (type.value === 'string') return { kind: 'text' }
  if (type.value === 'number' || type.value === 'integer') return { kind: 'number' }
  return type.value === 'boolean' ? { kind: 'switch' } : NONE
}

function pickOf(choices: JsonValue): ValueControl {
  if (choices.kind !== 'array' || choices.items.length === 0) return NONE
  const values = choices.items.flatMap(item => (item.kind === 'string' ? [item.value] : []))
  return values.length === choices.items.length ? { kind: 'pick', values } : NONE
}

const text = (value: JsonValue | undefined): string | null =>
  value?.kind === 'string' && value.value !== '' ? value.value : null

function namedPickOf(choices: JsonValue): ValueControl {
  if (choices.kind !== 'array' || choices.items.length === 0) return NONE
  const names = new Map<string, ValueName>()
  for (const choice of choices.items) {
    const value = member(choice, 'const')
    const title = text(member(choice, 'title'))
    if (value?.kind !== 'string') return NONE
    if (title !== null)
      names.set(value.value, { title, description: text(member(choice, 'description')) })
    else names.set(value.value, { title: value.value, description: null })
  }
  return { kind: 'pick', values: [...names.keys()], names }
}

export type FieldControl = Exclude<ValueControl, { kind: 'none' }>

export type FormField = Readonly<{
  key: string
  title: string | null
  required: boolean
  control: FieldControl
}>

/** A body the form can draw field by field, or one it can only take as JSON text. */
export type DataForm =
  | Readonly<{ kind: 'fields'; fields: readonly FormField[] }>
  | Readonly<{ kind: 'json' }>

const JSON_FORM: DataForm = { kind: 'json' }

const member = (value: JsonValue, key: string): JsonValue | undefined =>
  value.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined

function fieldControl(schema: JsonValue): FieldControl | undefined {
  const control = controlOf(schema)
  return control.kind === 'none' ? undefined : control
}

function requiredKeys(schema: JsonValue): ReadonlySet<string> {
  const required = member(schema, 'required')
  if (required?.kind !== 'array') return new Set()
  return new Set(required.items.flatMap(item => (item.kind === 'string' ? [item.value] : [])))
}

/** A top-level object of strings, enums, booleans and numbers is drawn; any other shape is JSON. */
export function formOf(schema: JsonValue): DataForm {
  const type = member(schema, 'type')
  const properties = member(schema, 'properties')
  if (type?.kind !== 'string' || type.value !== 'object' || properties?.kind !== 'object')
    return JSON_FORM
  const needed = requiredKeys(schema)
  const fields: FormField[] = []
  for (const { key, value } of properties.entries) {
    const control = fieldControl(value)
    if (control === undefined) return JSON_FORM
    const title = member(value, 'title')
    fields.push({
      key,
      title: title?.kind === 'string' ? title.value : null,
      required: needed.has(key),
      control,
    })
  }
  return fields.length === 0 ? JSON_FORM : { kind: 'fields', fields }
}

/** The kind of a declared value, which its control is chosen by: its format, else `enum`, else its type. */
export function valueKindOf(schema: JsonValue): string | null {
  const named = (key: string): string | null => {
    const value = member(schema, key)
    return value?.kind === 'string' && value.value !== '' ? value.value : null
  }
  return named('format') ?? (member(schema, 'enum') === undefined ? named('type') : 'enum')
}
