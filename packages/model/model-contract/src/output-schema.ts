import type { JsonValue } from '@omne-harness/json-text'
import { readShape, shapeDefect, shapeMisfit, valueUnder } from '@omne-harness/json-shape'
import type { Outcome } from '@omne-harness/operation-result'

// The output schema of a model call is a schema of the subset every supporting model record was measured on.
const WORDS = { schema: 'the output schema', text: 'the reply' } as const

/** Why a JSON Schema is no output schema a model call takes, saying where; null when it is one. */
export const outputSchemaDefect = (schema: JsonValue): string | null => shapeDefect(schema, WORDS)

/** Where a value does not fit an output schema; null when it fits. */
export const outputMisfit = (schema: JsonValue, value: JsonValue): string | null =>
  shapeMisfit(schema, value, WORDS)

/** The output schema plain JSON data is, as a request carries it; or why it is none. */
export const readOutputSchema = (value: unknown): Outcome<JsonValue, string> =>
  readShape(value, WORDS)

/** The value a reply is under its output schema: its text read as JSON and held to the schema. */
export const outputValueOf = (schema: JsonValue, reply: string): Outcome<unknown, string> =>
  valueUnder(schema, reply, WORDS)
