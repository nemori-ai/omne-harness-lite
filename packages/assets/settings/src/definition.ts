import canonicalize from 'canonicalize'
import { Ajv, type ValidateFunction } from 'ajv'
import { SettingDefinitionsSchema, type SettingDefinitions, type SettingItem } from './schema.ts'
import { immutable, withinSettingsBudget } from './value.ts'

export type SettingsInputFailure = Readonly<{ kind: 'invalid_input' | 'limit_exceeded' }>
export type SettingsDefinitionResult =
  | Readonly<{ kind: 'defined'; definition: SettingDefinitions }>
  | SettingsInputFailure

function validGroups(definition: SettingDefinitions): boolean {
  const groups = new Map(definition.groups.map(group => [group.id, group]))
  if (groups.size !== definition.groups.length) return false
  for (const group of groups.values()) {
    const seen = new Set([group.id])
    let parent = group.parentId
    while (parent !== null) {
      if (seen.has(parent)) return false
      seen.add(parent)
      const entry = groups.get(parent)
      if (!entry) return false
      parent = entry.parentId
    }
  }
  return definition.items.every(item => groups.has(item.groupId))
}

function safeSchema(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return true
  if (Array.isArray(value)) return value.every(safeSchema)
  return Object.entries(value).every(
    ([key, child]) =>
      !['$ref', '$dynamicRef', '$recursiveRef', '$id', 'pattern', 'patternProperties'].includes(
        key,
      ) && safeSchema(child),
  )
}

const CONTROL_FORMAT = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/u

/** A value schema without the format that names its control, such as `media.converter-choices`: it says nothing of the value. Any other format stays, and is refused, as nothing here checks one. */
function judging(schema: SettingItem['valueSchema']): SettingItem['valueSchema'] {
  const { format, ...rest } = schema as Record<string, unknown>
  return typeof format === 'string' && CONTROL_FORMAT.test(format)
    ? (rest as SettingItem['valueSchema'])
    : schema
}

const KEPT_VALIDATORS = 1024
const validators = new Map<string, ValidateFunction | undefined>()

function compiled(schema: SettingItem['valueSchema']): ValidateFunction | undefined {
  if (!safeSchema(schema)) return undefined
  try {
    return new Ajv({
      strict: true,
      allowUnionTypes: true,
      allErrors: false,
      validateFormats: true,
    }).compile(judging(schema))
  } catch {
    return undefined
  }
}

/** The validator of the value schema of an item. A schema of the same content compiles once. */
export function valueValidator(item: SettingItem): ValidateFunction | undefined {
  const text = canonicalize(item.valueSchema)
  if (text === undefined) return compiled(item.valueSchema)
  if (validators.has(text)) return validators.get(text)
  const validate = compiled(item.valueSchema)
  if (validators.size >= KEPT_VALIDATORS)
    validators.delete(validators.keys().next().value as string)
  validators.set(text, validate)
  return validate
}

function enumMetadata(item: SettingItem): boolean {
  const choices = item.valueSchema['enum']
  if (!Array.isArray(choices)) return true
  const labels = item.presentation.enumLabels ?? []
  if (labels.length !== choices.length) return false
  const keys = labels.map(label => canonicalize(label.value))
  return (
    new Set(keys).size === choices.length &&
    choices.every(value => keys.includes(canonicalize(value)))
  )
}

/** An experiment and an item given up: open to a person, with a value that holds without a word of theirs, and not both. */
function standingHolds({ presentation, category, ...item }: SettingItem): boolean {
  const { experiment, retired } = presentation
  if (experiment === undefined && retired === undefined) return true
  if (experiment !== undefined && retired !== undefined) return false
  return category !== 'governance' && item.default.kind === 'value'
}

const openLayers = ({
  perSession,
  sessionsOf,
  presentation,
  sensitivity,
  category,
  merge,
}: SettingItem): boolean =>
  perSession === true
    ? sensitivity === 'ordinary' && category === 'preference' && merge === 'override'
    : sessionsOf === undefined && presentation.opening === undefined

function semanticMetadata(item: SettingItem): boolean {
  const schema = item.valueSchema
  const types = Array.isArray(schema['type']) ? schema['type'] : [schema['type']]
  if ((types.includes('number') || types.includes('integer')) && !item.presentation.unit)
    return false
  if (!enumMetadata(item)) return false
  if (item.merge === 'disabled')
    return types.length === 1 && types[0] === 'boolean' && item.sensitivity === 'ordinary'
  return item.sensitivity !== 'secret' || item.default.kind === 'absent'
}

export function defineSettings(input: unknown): SettingsDefinitionResult {
  if (!withinSettingsBudget(input)) return { kind: 'limit_exceeded' }
  const parsed = SettingDefinitionsSchema.safeParse(input)
  if (!parsed.success) return { kind: 'invalid_input' }
  const definition = parsed.data
  if (
    !validGroups(definition) ||
    new Set(definition.items.map(item => item.id)).size !== definition.items.length
  )
    return { kind: 'invalid_input' }
  for (const item of definition.items) {
    const validate = valueValidator(item)
    if (
      !semanticMetadata(item) ||
      !openLayers(item) ||
      !standingHolds(item) ||
      !validate ||
      (item.default.kind === 'value' && !validate(item.default.value))
    )
      return { kind: 'invalid_input' }
  }
  return immutable({ kind: 'defined', definition })
}

export type SettingsIdentity = Readonly<{
  providerId: string
  definitionId: string
  groups: readonly Readonly<{ id: string; parentId: string | null }>[]
  items: readonly Readonly<
    Omit<SettingItem, 'presentation' | 'perSession' | 'sessionsOf'> & { adoption: string }
  >[]
}>

/** What a definition means. The version label and how it is presented (titles, texts, labels, units, order) are not part of it. */
export function settingsIdentity(
  definition: Pick<SettingDefinitions, 'providerId' | 'definitionId' | 'groups' | 'items'>,
): SettingsIdentity {
  return {
    providerId: definition.providerId,
    definitionId: definition.definitionId,
    groups: definition.groups.map(({ id, parentId }) => ({ id, parentId })),
    items: definition.items.map(
      ({ presentation, perSession: _perSession, sessionsOf: _sessionsOf, ...item }) => ({
        ...item,
        adoption: presentation.adoption,
      }),
    ),
  }
}
