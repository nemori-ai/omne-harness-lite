import { createHash } from 'node:crypto'
import { tenantCodec, type Access } from '@omne-harness/legal-identity'
import type { SessionAccessCheck, SessionId } from '@omne-harness/session-contract'
import type {
  SessionContentRead,
  SessionRequestContents,
} from '@omne-harness/session-cordis-contract'
import {
  blobRows,
  contentBatches,
  decodeExecutionRecordBlob,
  decodeSessionForkCall,
  executionRecordBlobFacts,
  EXECUTION_RECORD_HANDLERS,
  EXECUTION_RECORD_PROTOCOL,
  SESSION_FORK_CALL_HANDLER,
  SESSION_READ_PROTOCOL,
  type ExecutionBlobRecord,
} from '@omne-harness/session-storage-sql/participants'
import type { DomainRef, SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import { DEFAULT_CONTENT_CHUNK_BYTES } from './blocks-ahead.ts'
import { commitJournal, standingOf, type JournalCombination } from '../journal-commit.ts'
import { readOutput } from './journal-read.ts'
import { resolveSessionDomain, type JournalStateSource } from './journal-state.ts'

type Refused = Exclude<SessionContentRead<never>, { kind: 'value' }>
type Placed = Readonly<{ kind: 'ready'; domain: DomainRef }> | Refused
/** Where a session keeps its facts, and the session it was forked from, where each session has a domain of its own. */
export type SessionPlaces = Readonly<{
  domainOf(tenant: string, session: SessionId): Promise<Placed>
  sourceOf(
    tenant: string,
    session: SessionId,
    domain: DomainRef,
  ): Promise<SessionId | null | Refused>
}>

export type RequestContentsOptions<P> = Readonly<{
  storage: SqlStorage
  tenantDomainLookup: TenantDomainLookup
  sessionAccessCheck: SessionAccessCheck<P>
  combination: JournalCombination
  stopped?: () => boolean
  places?: SessionPlaces
  /** How much of what it kept or read this process holds, in characters. */
  knownBytes?: number
}>

export function sessionPlacesOf(where: JournalStateSource): SessionPlaces | undefined {
  if (where.sessionDomainLookup === undefined) return undefined
  return {
    domainOf: (tenant, session) => resolveSessionDomain(where, tenant, session),
    async sourceOf(tenant, session, domain) {
      const read = await readOutput(where.storage, {
        domain,
        handler: SESSION_FORK_CALL_HANDLER,
        protocol: SESSION_READ_PROTOCOL,
        input: { tenant, session },
      })
      if (read.kind === 'unread') return unavailable(`the fork is not readable: ${read.reason}`)
      const fork = decodeSessionForkCall(read.output)
      if (fork === 'malformed') return unavailable('the fork does not decode')
      return fork === null ? null : (fork.source as SessionId)
    },
  }
}

type Scope = Readonly<{ tenant: string; store: string; domain: DomainRef }>
const FORKS_BACK = 16
export const KNOWN_TEXT_BYTES = 16 * 1024 * 1024

const digestOf = (text: string): string =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`
const unavailable = (diagnostic: string): Refused => ({ kind: 'unavailable', diagnostic })
const DIGEST = /^sha256:[a-f0-9]{64}$/u

/** The texts asked for last, up to a size: the store keeps each for good, so one let go is read or kept again. */
class KnownTexts {
  readonly #held = new Map<string, string>()
  readonly #most: number
  #length = 0

  constructor(most: number) {
    this.#most = most
  }

  get(store: string, digest: string): string | undefined {
    const key = JSON.stringify([store, digest])
    const text = this.#held.get(key)
    if (text === undefined) return undefined
    this.#held.delete(key)
    this.#held.set(key, text)
    return text
  }

  set(store: string, digest: string, text: string): void {
    const key = JSON.stringify([store, digest])
    this.#drop(key)
    if (text.length > this.#most) return
    this.#held.set(key, text)
    this.#length += text.length
    for (const oldest of this.#held.keys()) {
      if (this.#length <= this.#most) break
      this.#drop(oldest)
    }
  }

  #drop(key: string): void {
    this.#length -= this.#held.get(key)?.length ?? 0
    this.#held.delete(key)
  }
}

/** Keeps a text where a session keeps its facts: in one commit, or where one does not hold it, its parts first and then the row that names them. */
function textKeeping<P>(
  options: Pick<RequestContentsOptions<P>, 'storage' | 'combination'>,
  generations: Map<string, number>,
) {
  async function put(
    scope: Scope,
    access: Access<P>,
    operation: string,
    blobs: readonly ExecutionBlobRecord[],
  ): Promise<Refused | 'too-large' | null> {
    const outcome = await commitJournal({
      storage: options.storage,
      domain: scope.domain,
      combination: options.combination,
      operation,
      recall: undefined,
      commands: [executionRecordBlobFacts({ tenant: access.tenant, blobs })],
      generations,
    })
    if (outcome.kind === 'committed') return null
    if (outcome.kind === 'refused' && outcome.reason === 'command_limit') return 'too-large'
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

  async function stored(scope: Scope, access: Access<P>, digest: string, text: string) {
    const operation = `request-content:${digest}`
    const blob = { digest, payload: text, media: 'application/json' }
    const whole = await put(scope, access, operation, [blob])
    if (whole !== 'too-large') return whole
    const rows = blobRows(blob, DEFAULT_CONTENT_CHUNK_BYTES)
    for (const [at, batch] of contentBatches(rows, DEFAULT_CONTENT_CHUNK_BYTES).entries()) {
      const refused = await put(scope, access, `${operation}:${String(at)}`, batch)
      if (refused !== null)
        return refused === 'too-large' ? unavailable('a part of the text is too large') : refused
    }
    return null
  }

  return stored
}

/** The texts the request records of a session name: kept where the session keeps its facts; a fork finds one in its source and keeps it. */
export function createRequestContents<P>(
  options: RequestContentsOptions<P>,
): SessionRequestContents<P> {
  const generations = new Map<string, number>()
  const known = new KnownTexts(options.knownBytes ?? KNOWN_TEXT_BYTES)
  const stored = textKeeping(options, generations)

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
      if (options.places !== undefined) {
        const own = await options.places.domainOf(tenant.value, session)
        if (own.kind !== 'ready') return own
        return { tenant: tenant.value, store: `${tenant.value}\n${session}`, domain: own.domain }
      }
      const domain = await options.tenantDomainLookup.lookup({ tenant: tenant.value })
      if (domain.kind === 'ready')
        return { tenant: tenant.value, store: tenant.value, domain: domain.domain }
      return unavailable(
        domain.kind === 'unregistered' ? 'the tenant has no transaction domain' : domain.diagnostic,
      )
    } catch (error) {
      return unavailable(`the access or domain check threw: ${String(error)}`)
    }
  }

  async function kept(scope: Scope, access: Access<P>, digest: string, text: string) {
    if (known.get(scope.store, digest) !== undefined) return null
    let refused
    try {
      refused = await stored(scope, access, digest, text)
    } catch (error) {
      return unavailable(`keeping the text threw: ${String(error)}`)
    }
    if (refused === null) known.set(scope.store, digest, text)
    return refused
  }

  async function readIn(tenant: string, domain: DomainRef, digest: string) {
    const result = await readOutput(options.storage, {
      domain,
      handler: EXECUTION_RECORD_HANDLERS.blob,
      protocol: EXECUTION_RECORD_PROTOCOL,
      input: { tenant, digest },
    })
    if (result.kind === 'unread') return unavailable(result.reason)
    const decoded = decodeExecutionRecordBlob(result.output)
    // The store answers `denied` for a digest it holds nothing under.
    if (decoded === null) return unavailable('the store gave an answer of no known kind')
    if (decoded.kind === 'denied') return null
    if (decoded.digest !== digest || digestOf(decoded.payload) !== digest)
      return unavailable('the kept text differs from its digest')
    return decoded.payload
  }

  async function fromSources(scope: Scope, session: SessionId, digest: string) {
    const { places } = options
    if (places === undefined) return null
    let at: Readonly<{ session: SessionId; domain: DomainRef }> = { session, domain: scope.domain }
    for (let hop = 0; hop < FORKS_BACK; hop += 1) {
      const source = await places.sourceOf(scope.tenant, at.session, at.domain)
      if (source === null || typeof source !== 'string') return source
      const placed = await places.domainOf(scope.tenant, source)
      if (placed.kind !== 'ready') return placed
      const text = await readIn(scope.tenant, placed.domain, digest)
      if (text !== null) return text
      at = { session: source, domain: placed.domain }
    }
    return null
  }

  return {
    async keep({ access, session, text }) {
      const scope = await scopeOf(access, session)
      if ('kind' in scope) return scope
      const digest = digestOf(text)
      const refused = await kept(scope, access, digest, text)
      return refused ?? { kind: 'value', value: digest }
    },
    async read({ access, session, digest }) {
      const scope = await scopeOf(access, session)
      if ('kind' in scope) return scope
      if (!DIGEST.test(digest)) return { kind: 'value', value: null }
      const held = known.get(scope.store, digest)
      if (held !== undefined) return { kind: 'value', value: held }
      const own = await readIn(scope.tenant, scope.domain, digest)
      if (typeof own === 'string') known.set(scope.store, digest, own)
      if (own !== null) return typeof own === 'string' ? { kind: 'value', value: own } : own
      const text = await fromSources(scope, session, digest)
      if (text === null || typeof text !== 'string') return text ?? { kind: 'value', value: null }
      return (await kept(scope, access, digest, text)) ?? { kind: 'value', value: text }
    },
  }
}
