import { createHash } from 'node:crypto'
import { tenantCodec, type Access } from '@omne-harness/legal-identity'
import type { SessionAccessCheck, SessionId } from '@omne-harness/session-contract'
import type {
  SessionContentRead,
  SessionRequestContents,
} from '@omne-harness/session-cordis-contract'
import {
  decodeExecutionRecordBlob,
  executionRecordBlobFacts,
  EXECUTION_RECORD_HANDLERS,
  EXECUTION_RECORD_PROTOCOL,
} from '@omne-harness/session-storage-sql/participants'
import type { DomainRef, SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import { commitJournal, standingOf, type JournalCombination } from '../journal-commit.ts'
import { readOutput } from './journal-read.ts'

export type RequestContentsOptions<P> = Readonly<{
  storage: SqlStorage
  tenantDomainLookup: TenantDomainLookup
  sessionAccessCheck: SessionAccessCheck<P>
  combination: JournalCombination
  stopped?: () => boolean
}>

type Refused = Exclude<SessionContentRead<never>, { kind: 'value' }>
type Scope = Readonly<{ tenant: string; domain: DomainRef }>

const digestOf = (text: string): string =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`
const unavailable = (diagnostic: string): Refused => ({ kind: 'unavailable', diagnostic })
const DIGEST = /^sha256:[a-f0-9]{64}$/u

/** The texts of the tenant's shared content store, admitted as `history.readAdoptedRequest` of the session. */
export function createRequestContents<P>(
  options: RequestContentsOptions<P>,
): SessionRequestContents<P> {
  const generations = new Map<string, number>()
  // What this process kept or read: a text is kept for good, so a digest known here needs no storage.
  const known = new Map<string, Map<string, string>>()
  const knownOf = (tenant: string): Map<string, string> => {
    const held = known.get(tenant) ?? new Map<string, string>()
    known.set(tenant, held)
    return held
  }

  async function scopeOf(access: Access<P>, session: SessionId): Promise<Scope | Refused> {
    if (options.stopped?.() === true) return unavailable('the agentJournal plugin has stopped')
    const tenant = tenantCodec.encode(access.tenant)
    if (!tenant.ok) return { kind: 'denied' }
    try {
      const allowed = await options.sessionAccessCheck.check({
        access,
        operation: 'history.readAdoptedRequest',
        target: { kind: 'session', session },
      })
      if (allowed.kind === 'denied') return { kind: 'denied' }
      if (allowed.kind === 'unavailable') return unavailable(allowed.diagnostic)
      const domain = await options.tenantDomainLookup.lookup({ tenant: tenant.value })
      if (domain.kind === 'ready') return { tenant: tenant.value, domain: domain.domain }
      return unavailable(
        domain.kind === 'unregistered' ? 'the tenant has no transaction domain' : domain.diagnostic,
      )
    } catch (error) {
      return unavailable(`the access or domain check threw: ${String(error)}`)
    }
  }

  async function stored(scope: Scope, access: Access<P>, digest: string, text: string) {
    const operation = `request-content:${digest}`
    const outcome = await commitJournal({
      storage: options.storage,
      domain: scope.domain,
      combination: options.combination,
      operation,
      recall: undefined,
      commands: [
        executionRecordBlobFacts({
          tenant: access.tenant,
          blobs: [{ digest, payload: text, media: 'application/json' }],
        }),
      ],
      generations,
    })
    if (outcome.kind === 'committed') return null
    if (outcome.kind === 'unknown') {
      const standing = await standingOf(
        options.storage,
        scope.domain,
        operation,
        outcome.attempt,
        undefined,
      )
      return standing === 'committed' ? null : unavailable('whether the text was kept is not known')
    }
    return unavailable(
      outcome.kind === 'refused'
        ? `the store refused the text: ${outcome.said}`
        : outcome.kind === 'rolled-back'
          ? 'keeping the text rolled back'
          : outcome.diagnostic,
    )
  }

  return {
    async keep({ access, session, text }) {
      const scope = await scopeOf(access, session)
      if ('kind' in scope) return scope
      const digest = digestOf(text)
      const held = knownOf(scope.tenant)
      if (held.has(digest)) return { kind: 'value', value: digest }
      let refused
      try {
        refused = await stored(scope, access, digest, text)
      } catch (error) {
        return unavailable(`keeping the text threw: ${String(error)}`)
      }
      if (refused !== null) return refused
      held.set(digest, text)
      return { kind: 'value', value: digest }
    },
    async read({ access, session, digest }) {
      const scope = await scopeOf(access, session)
      if ('kind' in scope) return scope
      if (!DIGEST.test(digest)) return { kind: 'value', value: null }
      const held = knownOf(scope.tenant)
      const kept = held.get(digest)
      if (kept !== undefined) return { kind: 'value', value: kept }
      const result = await readOutput(options.storage, {
        domain: scope.domain,
        handler: EXECUTION_RECORD_HANDLERS.blob,
        protocol: EXECUTION_RECORD_PROTOCOL,
        input: { tenant: scope.tenant, digest },
      })
      if (result.kind === 'unread') return unavailable(result.reason)
      const decoded = decodeExecutionRecordBlob(result.output)
      // The store answers `denied` for a digest it holds nothing under.
      if (decoded === null) return unavailable('the store gave an answer of no known kind')
      if (decoded.kind === 'denied') return { kind: 'value', value: null }
      if (decoded.digest !== digest || digestOf(decoded.payload) !== digest)
        return unavailable('the kept text differs from its digest')
      held.set(digest, decoded.payload)
      return { kind: 'value', value: decoded.payload }
    },
  }
}
