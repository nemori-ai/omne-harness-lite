import type { CallResult } from './link.ts'

/** Why a session could not be started with a definition, when the definition itself is the reason. */
export function definitionRefusal(result: CallResult, name: string): string | null {
  if (result.kind !== 'response' || result.outcome !== 'invalid') return null
  const { definition } = result.body as { definition?: { reason?: unknown } }
  return definition?.reason === 'not-master'
    ? `the Agent definition ${name} is non-master: other sessions hand it work, and a person cannot start a session with it`
    : null
}
