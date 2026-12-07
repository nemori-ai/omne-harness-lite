import { createHash } from 'node:crypto'
import type { Failure, LoopData, LoopGraphs } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  decodeExecutionRecordBlob,
  EXECUTION_RECORD_HANDLERS,
  EXECUTION_RECORD_PROTOCOL,
} from '@omne-harness/session-storage-sql/participants'
import type { SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import { readOutput } from './journal-read.ts'

const OWNER = '@omne-harness/session-adapters/loop-graphs'
const unavailable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: OWNER,
  diagnostic,
})
const hash = (payload: string) => `sha256:${createHash('sha256').update(payload).digest('hex')}`

export type SessionLoopGraphsOptions = Readonly<{
  storage: SqlStorage
  tenantDomainLookup: TenantDomainLookup
}>

/** Agent's graphs by digest: each one a session was created with, kept once for its tenant. */
export function sessionLoopGraphs(options: SessionLoopGraphsOptions): LoopGraphs<unknown> {
  return {
    async read({ tenant, digest }) {
      const text = tenantCodec.encode(tenant)
      if (!text.ok) return fail({ kind: 'denied', action: 'read-loop-graph' })
      let found
      try {
        found = await options.tenantDomainLookup.lookup({ tenant: text.value })
      } catch (error) {
        return fail(unavailable(`tenant domain lookup threw: ${String(error)}`))
      }
      if (found.kind !== 'ready')
        return fail(
          unavailable(
            found.kind === 'unregistered'
              ? 'the tenant has no transaction domain'
              : found.diagnostic,
          ),
        )
      const result = await readOutput(options.storage, {
        domain: found.domain,
        handler: EXECUTION_RECORD_HANDLERS.blob,
        protocol: EXECUTION_RECORD_PROTOCOL,
        input: { tenant: text.value, digest },
      })
      if (result.kind === 'unread') return fail(unavailable(result.reason))
      const kept = decodeExecutionRecordBlob(result.output)
      if (kept?.kind !== 'blob') return fail(unavailable(`no graph is kept as ${digest}`))
      if (hash(kept.payload) !== digest)
        return fail(unavailable(`the graph kept as ${digest} differs from its digest`))
      return succeed(JSON.parse(kept.payload) as LoopData)
    },
  }
}
