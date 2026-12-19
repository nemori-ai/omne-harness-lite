import type { CompactionFailure } from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  isDefaultCompactionConfiguration,
  type StateFoldedWzConfiguration,
} from './default-configuration.ts'
import { canonical } from './evidence.ts'

export type FoldCheckpoint = Readonly<{
  version: 2
  phase: 'folded'
  configuration: StateFoldedWzConfiguration
}>

export function encodeFoldCheckpoint(configuration: StateFoldedWzConfiguration): string {
  return canonical({ version: 2, phase: 'folded', configuration })
}

export function readFoldCheckpoint(
  text: string,
): Outcome<StateFoldedWzConfiguration, CompactionFailure> {
  const invalid = () =>
    fail<CompactionFailure>({
      kind: 'invalid',
      field: 'execution',
      reason: 'corrupt default compaction checkpoint',
    })
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return invalid()
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return invalid()
  const record = raw as Record<string, unknown>
  if (Object.keys(record).length !== 3 || record.version !== 2 || record.phase !== 'folded')
    return invalid()
  if (!isDefaultCompactionConfiguration(record.configuration)) return invalid()
  return succeed(record.configuration)
}
