import type { JsonValue } from '@omne-harness/sql-contract'
import { decodeValue, sha256 } from '../codec.ts'
import type { WorkIndexInput } from './history-index.ts'

export type SettledExecutions = NonNullable<WorkIndexInput['executions']>

export const EXECUTIONS_NEEDED = 'executions-needed'

export const settledText = (item: SettledExecutions[number]): string =>
  JSON.stringify([item.run, item.execution.execution, item.execution.readThrough])

export const settledDigest = (texts: readonly string[]): string => sha256(texts.join('\n'))

const HELD_SESSIONS = 256

const held = new Map<string, Readonly<{ digest: string; list: SettledExecutions }>>()

function remember(key: string, digest: string, list: SettledExecutions): void {
  held.delete(key)
  held.set(key, { digest, list })
  for (const oldest of held.keys()) {
    if (held.size <= HELD_SESSIONS) break
    held.delete(oldest)
  }
}

function listed(
  key: string,
  digest: string,
  list: JsonValue | undefined,
): SettledExecutions | null {
  if (list === undefined) {
    const known = held.get(key)
    return known?.digest === digest ? known.list : null
  }
  const given = decodeValue(list) as SettledExecutions
  if (!Array.isArray(given) || settledDigest(given.map(settledText)) !== digest)
    throw new Error('invalid input')
  remember(key, digest, given)
  return given
}

export function snapshotAsked(
  scope: Readonly<{ tenant: string; session: string }>,
  input: Readonly<Record<string, JsonValue>>,
): WorkIndexInput | null {
  const { snapshot, executions } = input
  if (snapshot === undefined || typeof executions !== 'object' || executions === null)
    throw new Error('invalid input')
  const { digest, list } = executions as Readonly<Record<string, JsonValue>>
  if (typeof digest !== 'string') throw new Error('invalid input')
  const settled = listed(JSON.stringify([scope.tenant, scope.session]), digest, list)
  return settled === null
    ? null
    : { ...(decodeValue(snapshot) as WorkIndexInput), executions: settled }
}
