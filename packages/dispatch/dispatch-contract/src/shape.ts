import { readShape, valueUnder } from '@omne-harness/json-shape'
import { z } from 'zod'

// A report shape is a schema of the one subset the system checks itself; a report is held to it as JSON.
const WORDS = { schema: 'the report shape', text: 'the report' } as const

/** Why a report shape is none the subset takes, saying where; null when it is one. */
export function reportShapeDefect(shape: unknown): string | null {
  const read = readShape(shape, WORDS)
  return 'failure' in read ? read.failure : null
}

/** Where a report does not fit the shape of its dispatch; null when it fits. */
export function reportMisfit(shape: unknown, text: string): string | null {
  const read = readShape(shape, WORDS)
  const value = 'ok' in read ? valueUnder(read.ok, text, WORDS) : read
  return 'failure' in value ? value.failure : null
}

const INPUT = { schema: 'the input shape', text: 'the input' } as const

export function inputShapeDefect(shape: unknown): string | null {
  const read = readShape(shape, INPUT)
  return 'failure' in read ? read.failure : null
}

export function inputMisfit(shape: unknown, text: string): string | null {
  const read = readShape(shape, INPUT)
  const value = 'ok' in read ? valueUnder(read.ok, text, INPUT) : read
  return 'failure' in value ? value.failure : null
}

export const reportShapeSchema = z.record(z.string(), z.json())
export type ReportShape = z.infer<typeof reportShapeSchema>
