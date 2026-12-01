import { z } from 'zod'

/** The name of an attribute an event type declares it can be filtered by. */
export const attributeNameSchema = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9_-]*$/)
export const attributeValueSchema = z.string().min(1).max(500)

/** What an event carries beside its objects: only names its type declared, each with one text value. */
export const attributesSchema = z.record(attributeNameSchema, attributeValueSchema).readonly()
export type Attributes = z.infer<typeof attributesSchema>

export const conditionSchema = z.union([
  z.strictObject({ equals: attributeValueSchema }).readonly(),
  z.strictObject({ in: z.array(attributeValueSchema).min(1).max(100).readonly() }).readonly(),
])
export type Condition = z.infer<typeof conditionSchema>

/** Conditions on attributes, all of which an event has to meet; none narrows nothing. A filter only narrows. */
export const filterSchema = z.record(attributeNameSchema, conditionSchema).readonly()
export type Filter = z.infer<typeof filterSchema>

export type AttributeDeclaration = Readonly<{
  name: string
  label: string
  atSource: boolean
}>

const valuesOf = (condition: Condition): readonly string[] =>
  'equals' in condition ? [condition.equals] : [...new Set(condition.in)].sort()

export function filterKey(filter: Filter | undefined): string {
  if (filter === undefined) return ''
  const names = Object.keys(filter).sort()
  return names.length === 0
    ? ''
    : JSON.stringify(names.map(name => [name, valuesOf(filter[name]!)]))
}

export const sameFilter = (a: Filter | undefined, b: Filter | undefined): boolean =>
  filterKey(a) === filterKey(b)
