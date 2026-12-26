import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { readSharedBlob } from './shared-blobs.ts'

type Facts = Readonly<Record<string, JsonValue>>

const isFacts = (value: unknown): value is Facts =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The facts a commit means: its own, or those of the command it handed over ahead and names. */
export function meantFacts(facts: Facts, port: ParticipantPort): Facts | null {
  if (facts['intent'] !== 'handed') return facts
  const { tenant, digest } = facts
  if (typeof tenant !== 'string' || typeof digest !== 'string') return null
  const body = readSharedBlob(port, tenant, digest)
  if (body === null) return null
  const meant: unknown = JSON.parse(body.payload)
  return isFacts(meant) && meant['intent'] === 'command' ? meant : null
}
