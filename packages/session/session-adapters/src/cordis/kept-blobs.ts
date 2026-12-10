import { createHash } from 'node:crypto'
import type { Failure } from '@omne-harness/agent-contract'
import { readJsonText, type JsonLimits, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  decodeExecutionRecordBlob,
  EXECUTION_RECORD_HANDLERS,
  EXECUTION_RECORD_PROTOCOL,
} from '@omne-harness/session-storage-sql/participants'
import type { SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import { blobRowDigest } from './journal-batch.ts'
import { readOutput } from './journal-read.ts'
import type { DomainResolution } from './journal-state.ts'

/** The key a blob row is kept under: the sha256 of its payload, written with its algorithm. */
export const rowDigestOf = (payload: string): string =>
  `sha256:${createHash('sha256').update(payload).digest('hex')}`

export type KeptAt = Readonly<{ execution?: string | undefined; session?: string | undefined }>

export type KeptBlobsOptions = Readonly<{
  storage: SqlStorage
  tenantDomainLookup: TenantDomainLookup
  /** Sessions keep domains of their own: where the session a thing was kept for keeps its facts. */
  keptDomain?: (tenant: string, at: KeptAt) => Promise<DomainResolution>
}>

async function tenantDomainOf(
  lookup: TenantDomainLookup,
  tenant: string,
): Promise<DomainResolution> {
  let found
  try {
    found = await lookup.lookup({ tenant })
  } catch (error) {
    return { kind: 'unavailable', diagnostic: `tenant domain lookup threw: ${String(error)}` }
  }
  if (found.kind === 'ready') return { kind: 'ready', domain: found.domain }
  const diagnostic =
    found.kind === 'unregistered' ? 'the tenant has no transaction domain' : found.diagnostic
  return { kind: 'unavailable', diagnostic }
}

/** Who reads, for which action, and what it calls the thing kept: its failures are told in those words. */
export type KeptReader = Readonly<{ owner: string; action: string; what: string }>

const VALUES: KeptReader = {
  owner: '@omne-harness/session-adapters/kept-values',
  action: 'read-kept-value',
  what: 'value',
}
const UNBOUNDED: JsonLimits = {
  maxBytes: Number.MAX_SAFE_INTEGER,
  maxDepth: Number.MAX_SAFE_INTEGER,
  maxItems: Number.MAX_SAFE_INTEGER,
  maxMembers: Number.MAX_SAFE_INTEGER,
  maxStringLength: Number.MAX_SAFE_INTEGER,
  maxNumberLength: Number.MAX_SAFE_INTEGER,
}

const unavailable = (owner: string, diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner,
  diagnostic,
})

/** The text a tenant keeps once in the execution record's shared rows under the digest of its payload. */
export async function readKeptBlob(
  options: KeptBlobsOptions,
  reader: KeptReader,
  input: Readonly<{ tenant: TenantId; digest: string }> & KeptAt,
): Promise<Outcome<string, Failure>> {
  const { owner, action, what } = reader
  const { tenant, digest, execution, session } = input
  const text = tenantCodec.encode(tenant)
  if (!text.ok) return fail({ kind: 'denied', action })
  const found =
    options.keptDomain === undefined
      ? await tenantDomainOf(options.tenantDomainLookup, text.value)
      : await options.keptDomain(text.value, { execution, session })
  if (found.kind !== 'ready') return fail(unavailable(owner, found.diagnostic))
  const result = await readOutput(options.storage, {
    domain: found.domain,
    handler: EXECUTION_RECORD_HANDLERS.blob,
    protocol: EXECUTION_RECORD_PROTOCOL,
    input: { tenant: text.value, digest },
  })
  if (result.kind === 'unread') return fail(unavailable(owner, result.reason))
  const kept = decodeExecutionRecordBlob(result.output)
  if (kept?.kind !== 'blob') return fail(unavailable(owner, `no ${what} is kept as ${digest}`))
  if (rowDigestOf(kept.payload) !== digest)
    return fail(unavailable(owner, `the ${what} kept as ${digest} differs from its digest`))
  return succeed(kept.payload)
}

/** A value a record of a session refers to by the digest of its canonical form, kept for its readers in the shared rows. */
export async function readKeptValue(
  options: KeptBlobsOptions,
  input: Readonly<{ tenant: TenantId; digest: string; session?: string | undefined }>,
): Promise<Outcome<JsonValue, Failure>> {
  const kept = await readKeptBlob(options, VALUES, {
    tenant: input.tenant,
    digest: blobRowDigest(input.digest),
    session: input.session,
  })
  if ('failure' in kept) return kept
  const read = readJsonText(kept.ok, UNBOUNDED)
  if (read.kind !== 'ok')
    return fail(unavailable(VALUES.owner, `the value kept as ${input.digest} is not JSON`))
  return succeed(read.value)
}
