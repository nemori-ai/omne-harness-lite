import type { JsonValue } from '@omne-harness/sql-contract'
import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { membershipsOf, sqlTxn, stateOf } from './facts.ts'
import type { SqlPort } from './sql-port.ts'
import { HANDLER, PROTOCOL } from './schema.ts'
import { storedAdoption } from './source-facts.ts'
import { copyReads } from './copy-facts.ts'
import { changesFrom, storedChange, storedChanges } from './change-facts.ts'

/** Each read of the repository port, by its name. All but the last are for a tenant and return only what that tenant is related to. */
export const READS = {
  state: stateOf,
  memberships: membershipsOf,
  operation: (port: SqlPort, tenant: string, operation: string) =>
    sqlTxn(port).operation(tenant, operation),
  'source-revision': (port: SqlPort, tenant: string, workspace: string) =>
    sqlTxn(port).sourceRevision(workspace, tenant),
  adoption: storedAdoption,
  change: storedChange,
  changes: storedChanges,
  'changes-from': changesFrom,
  ...copyReads,
} as const

export type ReadName = keyof typeof READS

function requestOf(input: JsonValue): { read: ReadName; args: string[] } | null {
  const { read, args } = (input ?? {}) as { read?: JsonValue; args?: JsonValue }
  if (!Object.hasOwn(READS, read as string)) return null
  if (!Array.isArray(args) || !args.every(arg => typeof arg === 'string')) return null
  return { read: read as ReadName, args: args as string[] }
}

export default {
  handler: HANDLER,
  protocol: PROTOCOL,
  read(input, port) {
    const request = requestOf(input)
    if (request === null) return { kind: 'failed', diagnostic: 'invalid_workspace_read' }
    const run = READS[request.read] as (port: SqlPort, ...args: string[]) => unknown
    return { kind: 'read', output: (run(port, ...request.args) ?? null) as JsonValue }
  },
} satisfies ReadHandlerModule
