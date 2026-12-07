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
import type { DomainResolution } from './journal-state.ts'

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
  /** Sessions keep domains of their own: where the session of an execution keeps its facts. */
  executionDomain?: (tenant: string, execution: string | undefined) => Promise<DomainResolution>
}>

async function tenantDomain(lookup: TenantDomainLookup, tenant: string): Promise<DomainResolution> {
  let found
  try {
    found = await lookup.lookup({ tenant })
  } catch (error) {
    return { kind: 'unavailable', diagnostic: `tenant domain lookup threw: ${String(error)}` }
  }
  if (found.kind === 'ready') return found
  const diagnostic =
    found.kind === 'unregistered' ? 'the tenant has no transaction domain' : found.diagnostic
  return { kind: 'unavailable', diagnostic }
}

/** Agent's graphs by digest: each one a session was created with, kept where the session keeps its facts. */
export function sessionLoopGraphs(options: SessionLoopGraphsOptions): LoopGraphs<unknown> {
  return {
    async read({ tenant, digest, execution }) {
      const text = tenantCodec.encode(tenant)
      if (!text.ok) return fail({ kind: 'denied', action: 'read-loop-graph' })
      const found =
        options.executionDomain === undefined
          ? await tenantDomain(options.tenantDomainLookup, text.value)
          : await options.executionDomain(text.value, execution)
      if (found.kind !== 'ready') return fail(unavailable(found.diagnostic))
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
