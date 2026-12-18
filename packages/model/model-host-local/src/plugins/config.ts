import { fieldOf, isIntegerAtLeast, rejected, type Parsed } from '../fields.ts'
import { isDelayTable } from './push-values.ts'

function schemaOf<T>(validate: (value: unknown) => Parsed<T>) {
  return { '~standard': { version: 1 as const, vendor: 'model-host-local', validate } }
}

export type ModelHostSettings = Readonly<{
  concurrencyLimit: number
  scanBatchSize: number
  /** The pauses before each next drive of a call whose drives keep asking to be woken again. */
  delaysMs: readonly number[]
}>

function parseHostSettings(value: unknown): Parsed<ModelHostSettings> {
  const concurrencyLimit = fieldOf(value, 'concurrencyLimit')
  if (!isIntegerAtLeast(concurrencyLimit, 1))
    return rejected('concurrencyLimit must be a positive safe integer')
  const scanBatchSize = fieldOf(value, 'scanBatchSize')
  if (!isIntegerAtLeast(scanBatchSize, 1))
    return rejected('scanBatchSize must be a positive safe integer')
  const delaysMs = fieldOf(value, 'delaysMs')
  if (!isDelayTable(delaysMs)) return rejected('delaysMs must list integers of at least 1')
  return { value: { concurrencyLimit, scanBatchSize, delaysMs: [...delaysMs] } }
}

export const modelHostConfigSchema = schemaOf(parseHostSettings)

export type ModelPreparationSettings = Readonly<{
  maxCitedCalls: number
}>

function parsePreparationSettings(value: unknown): Parsed<ModelPreparationSettings> {
  const maxCitedCalls = fieldOf(value, 'maxCitedCalls')
  if (!isIntegerAtLeast(maxCitedCalls, 1))
    return rejected('maxCitedCalls must be a positive safe integer')
  return { value: { maxCitedCalls } }
}

export const modelPreparationConfigSchema = schemaOf(parsePreparationSettings)
