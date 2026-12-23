import { sessionEpochOf } from './history-epoch.ts'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type {
  Access,
  AgentExecutionId,
  CompactionInputStore,
  DurableEvidence,
  Failure,
  Reply,
} from '@omne-harness/agent-contract'
import { decodeAgentExecutionId } from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionAccessCheck, SessionId } from '@omne-harness/session-contract'
import {
  decodeExecutionRecordBlobs,
  blobRows,
  executionRecordBlobFacts,
  frozenHistoryClaim,
  EXECUTION_RECORD_HANDLERS,
  EXECUTION_RECORD_PROTOCOL,
  READ_PAGE_ROWS,
  SESSION_COMPACTION_INPUT_CHECK_HANDLER,
  SESSION_FROZEN_MESSAGES_HANDLER,
  SESSION_READ_PROTOCOL,
} from '@omne-harness/session-storage-sql/participants'
import type {
  DomainRef,
  FactCommandV2,
  SessionDomainLookup,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'
import {
  commitJournal,
  refusalFailure,
  standingOf,
  type JournalCombination,
} from '../journal-commit.ts'
import { createSessionCompactionInputs } from '../compaction-inputs.ts'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonical } from '../testing/canonical.ts'
import { blobBatches, DEFAULT_CONTENT_CHUNK_BYTES } from './blocks-ahead.ts'
import { readOutput } from './journal-read.ts'
import { resolveSessionDomain } from './journal-state.ts'

export type SessionCompactionInputsOptions<P> = Readonly<{
  storage: SqlStorage
  tenantDomainLookup: TenantDomainLookup
  /** Where a session's facts live, when the assembly keeps them apart from the tenant's. */
  sessionDomainLookup?: SessionDomainLookup
  sessionAccessCheck: SessionAccessCheck<P>
  combination: JournalCombination
  sessionOf(input: Access<P> & Readonly<{ execution: AgentExecutionId }>): Reply<SessionId>
}>

const OWNER = '@omne-harness/session-adapters/compaction-inputs'
const VERSION = 'session/compaction-input/1'
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const sourceRecord = z.tuple([z.literal(VERSION), z.string(), z.string(), z.string(), digest])
const rootSchema = z
  .object({
    schema: z.literal(VERSION),
    tenant: z.string(),
    session: z.string(),
    execution: z.string(),
    preparation: z.string(),
    manifest: digest,
    originals: z.array(z.object({ digest, entry: z.string() }).strict()),
  })
  .strict()
const frozenMessagesSchema = z
  .object({
    kind: z.literal('messages'),
    messages: z.array(z.object({ entry: z.string(), payload: z.string().nullable() }).strict()),
    rest: z.array(z.string()),
  })
  .strict()
const frozenSchema = z.object({
  entries: z.array(z.object({ ref: z.string(), sequence: z.string(), message: digest })),
  head: z.object({
    history: z.object({
      epoch: z.string(),
      origin: z.string(),
      upper: z.string(),
      base: z.unknown(),
      logOrder: z.array(z.string()),
      barriers: z.array(z.string()),
      protected: z.array(z.string()),
    }),
  }),
})
const hash = (payload: string) => `sha256:${createHash('sha256').update(payload).digest('hex')}`
const unavailable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: OWNER,
  diagnostic,
})
const invalid = (reason: string): Failure => ({
  kind: 'invalid',
  field: 'compaction-input',
  reason,
})
// A read over a limit of the storage answers the same each time, so it is no dependency to wait for.
const unread = (reason: string): Failure =>
  reason === 'read_limit' ? invalid('a read is over a limit of the storage') : unavailable(reason)
const denied = (): Failure => ({ kind: 'denied', action: 'read-compaction-input' })

type Scope = Readonly<{ tenant: string; session: SessionId; domain: DomainRef }>

async function scopeOf<P>(
  options: SessionCompactionInputsOptions<P>,
  input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
  operation: 'history.readModelView' | 'history.readCompactionInput',
): Reply<Scope> {
  const tenant = tenantCodec.encode(input.tenant)
  if (!tenant.ok) return fail(denied())
  const session = await options.sessionOf(input)
  if ('failure' in session) return session
  try {
    const allowed = await options.sessionAccessCheck.check({
      access: input,
      operation,
      target: { kind: 'session', session: session.ok },
    })
    if (allowed.kind === 'denied') return fail(denied())
    if (allowed.kind === 'unavailable') return fail(unavailable(allowed.diagnostic))
    // The frozen input, the entry messages and the history check are the session's own facts.
    const domain = await resolveSessionDomain(options, tenant.value, session.ok)
    if (domain.kind !== 'ready') return fail(unavailable(domain.diagnostic))
    return succeed({ tenant: tenant.value, session: session.ok, domain: domain.domain })
  } catch {
    return fail(unavailable('the input access or domain check threw'))
  }
}

/** What was frozen and is no longer kept: asking again will not bring it back. */
const RECLAIMED: Failure = { kind: 'reclaimed' }

type Page = Readonly<{
  found: readonly (readonly [string, string | null])[]
  rest: readonly string[]
}>

/** The bodies of these digests, page by page, each checked against the digest it was asked by. */
async function pages(
  wanted: ReadonlyMap<string, string>,
  read: (names: readonly string[]) => Reply<Page>,
  into: Map<string, string>,
): Reply<void> {
  let left = [...wanted.keys()]
  while (left.length > 0) {
    const page = await read(left.slice(0, READ_PAGE_ROWS))
    if ('failure' in page) return page
    for (const [name, payload] of page.ok.found) {
      const digest = wanted.get(name)
      if (payload === null || digest === undefined) return fail(RECLAIMED)
      if (hash(payload) !== digest) return fail(invalid('a frozen body differs from its digest'))
      into.set(digest, payload)
    }
    const served = left.slice(0, READ_PAGE_ROWS).length - page.ok.rest.length
    if (served < 1) return fail(unavailable('a page of the frozen input came back empty'))
    left = [...page.ok.rest, ...left.slice(READ_PAGE_ROWS)]
  }
  return succeed(undefined)
}

const ownBodies =
  (storage: SqlStorage, scope: Scope) =>
  async (digests: readonly string[]): Reply<Page> => {
    const result = await readOutput(storage, {
      domain: scope.domain,
      handler: EXECUTION_RECORD_HANDLERS.blobs,
      protocol: EXECUTION_RECORD_PROTOCOL,
      input: { tenant: scope.tenant, digests: [...digests] },
    })
    if (result.kind === 'unread') return fail(unread(result.reason))
    const decoded = decodeExecutionRecordBlobs(result.output)
    if (decoded === null) return fail(unavailable('the frozen input bodies do not decode'))
    const missing = decoded.missing.map(digest => [digest, null] as const)
    const found = decoded.blobs.map(({ digest, payload }) => [digest, payload] as const)
    return succeed({ found: [...found, ...missing], rest: decoded.rest })
  }

const historyBodies =
  (storage: SqlStorage, scope: Scope, frozenEpoch: string) =>
  async (entries: readonly string[]): Reply<Page> => {
    const result = await readOutput(storage, {
      domain: scope.domain,
      handler: SESSION_FROZEN_MESSAGES_HANDLER,
      protocol: SESSION_READ_PROTOCOL,
      input: {
        tenant: scope.tenant,
        session: scope.session,
        entries: [...entries],
        frozenEpoch,
      },
    })
    if (result.kind === 'unread') return fail(unread(result.reason))
    const decoded = frozenMessagesSchema.safeParse(result.output)
    if (!decoded.success) return fail(unavailable('the frozen messages do not decode'))
    const { messages, rest } = decoded.data
    return succeed({ found: messages.map(({ entry, payload }) => [entry, payload] as const), rest })
  }

async function bodyOf(storage: SqlStorage, scope: Scope, digest: string): Reply<string> {
  const into = new Map<string, string>()
  const read = await pages(new Map([[digest, digest]]), ownBodies(storage, scope), into)
  if ('failure' in read) return read
  const payload = into.get(digest)
  return payload === undefined ? fail(RECLAIMED) : succeed(payload)
}

async function boundSource<P>(
  options: SessionCompactionInputsOptions<P>,
  input: Access<P> & Readonly<{ source: DurableEvidence }>,
) {
  const tenant = tenantCodec.encode(input.tenant)
  if (!tenant.ok) return fail(denied())
  let raw: unknown
  try {
    raw = JSON.parse(input.source.record)
  } catch {
    return fail(invalid('invalid source record'))
  }
  const record = sourceRecord.safeParse(raw)
  if (!record.success || input.source.owner !== OWNER || input.source.revision !== '1')
    return fail(invalid('unknown input source'))
  const [, recordedTenant, executionText, session, rootDigest] = record.data
  if (recordedTenant !== tenant.value) return fail(denied())
  if (rootDigest !== input.source.digest) return fail(invalid('source digest differs'))
  const execution = decodeAgentExecutionId(executionText)
  if ('failure' in execution) return fail(invalid('invalid execution identity'))
  const scope = await scopeOf(
    options,
    { ...input, execution: execution.ok },
    'history.readCompactionInput',
  )
  if ('failure' in scope) return scope
  if (scope.ok.session !== session) return fail(denied())
  const body = await bodyOf(options.storage, scope.ok, rootDigest)
  if ('failure' in body) return body
  let root: unknown
  try {
    root = JSON.parse(body.ok)
  } catch {
    return fail(invalid('invalid source body'))
  }
  const parsed = rootSchema.safeParse(root)
  if (
    !parsed.success ||
    parsed.data.tenant !== recordedTenant ||
    parsed.data.session !== session ||
    parsed.data.execution !== executionText
  )
    return fail(invalid('source ownership differs'))
  return succeed({
    scope: scope.ok,
    manifest: parsed.data.manifest,
    originals: parsed.data.originals,
  })
}

/** Whether what is to be frozen is still the history of the session. */
async function verified(storage: SqlStorage, scope: Scope, manifest: string): Reply<void> {
  const frozen = frozenSchema.safeParse(JSON.parse(manifest))
  if (!frozen.success) return fail(invalid('invalid input manifest'))
  const { entries, head } = frozen.data
  const epoch = sessionEpochOf(head.history.epoch)
  const check = await readOutput(storage, {
    domain: scope.domain,
    handler: SESSION_COMPACTION_INPUT_CHECK_HANDLER,
    protocol: SESSION_READ_PROTOCOL,
    input: {
      tenant: scope.tenant,
      session: scope.session,
      ...frozenHistoryClaim({ ...head.history, epoch, entries }),
    },
  })
  if (check.kind === 'unread') return fail(unread(check.reason))
  const checked = z
    .object({
      kind: z.enum(['verified', 'changed', 'invalid', 'unavailable']),
      reason: z.string().optional(),
    })
    .safeParse(check.output)
  if (!checked.success) return fail(invalid('invalid history validation response'))
  if (checked.data.kind === 'changed') return fail({ kind: 'changed' })
  if (checked.data.kind === 'invalid')
    return fail(invalid(checked.data.reason ?? 'the history differs'))
  if (checked.data.kind !== 'verified')
    return fail(unavailable('the current history evidence is unavailable'))
  return succeed(undefined)
}

export function createSqlCompactionInputs<P>(
  options: SessionCompactionInputsOptions<P>,
): CompactionInputStore<P> {
  const generations = new Map<string, number>()
  const store = async (
    domain: DomainRef,
    operation: string,
    command: FactCommandV2,
  ): Reply<void> => {
    const { storage, combination } = options
    let result
    try {
      result = await commitJournal({
        storage,
        domain,
        combination,
        operation,
        recall: undefined,
        commands: [command],
        generations,
      })
    } catch {
      return fail(unavailable('publication outcome is unknown; retain the original input'))
    }
    if (result.kind === 'committed') return succeed(undefined)
    if (result.kind === 'unknown') {
      const standing = await standingOf(storage, domain, operation, result.attempt, undefined)
      return standing === 'committed'
        ? succeed(undefined)
        : fail(unavailable('publication is not yet established under the original operation'))
    }
    if (result.kind === 'refused') return fail(refusalFailure(result))
    return fail(
      unavailable(
        result.kind === 'rolled-back' ? 'input publication rolled back' : result.diagnostic,
      ),
    )
  }

  return createSessionCompactionInputs({
    async publish(input) {
      const scope = await scopeOf(options, input, 'history.readModelView')
      if ('failure' in scope) return scope
      const manifest = input.blobs.find(body => body.digest === input.manifest)
      if (manifest === undefined) return fail(invalid('the frozen input manifest is missing'))
      const current = await verified(options.storage, scope.ok, manifest.payload)
      if ('failure' in current) return current
      const originals: { digest: string; entry: string }[] = []
      for (const body of input.blobs) {
        if (body.history === undefined) continue
        originals.push({ digest: body.digest, entry: body.history.entry })
      }
      const payload = canonical({
        schema: VERSION,
        tenant: scope.ok.tenant,
        session: scope.ok.session,
        execution: input.execution,
        preparation: input.preparation,
        manifest: input.manifest,
        originals,
      })
      const rootDigest = hash(payload)
      const source = {
        owner: OWNER,
        record: JSON.stringify([
          VERSION,
          scope.ok.tenant,
          input.execution,
          scope.ok.session,
          rootDigest,
        ]),
        revision: '1',
        digest: rootDigest,
      }
      const own = input.blobs.filter(body => body.history === undefined)
      const bodies = [...own, { digest: rootDigest, payload }].map(body => ({
        digest: body.digest,
        payload: body.payload,
        media: 'application/json',
      }))
      // The root goes last: until it is stored, nothing names the bodies before it.
      const rows = bodies.flatMap(body => blobRows(body, DEFAULT_CONTENT_CHUNK_BYTES))
      for (const [at, batch] of blobBatches(rows, DEFAULT_CONTENT_CHUNK_BYTES).entries()) {
        const stored = await store(
          scope.ok.domain,
          `compaction-input:${rootDigest}:${at}`,
          executionRecordBlobFacts({ tenant: input.tenant, blobs: batch }),
        )
        if ('failure' in stored) return stored
      }
      return succeed(source)
    },
    async open(input) {
      const source = await boundSource(options, input)
      if ('failure' in source) return source
      const { scope } = source.ok
      const manifest = await bodyOf(options.storage, scope, source.ok.manifest)
      if ('failure' in manifest) return manifest
      const history = z
        .object({ head: z.object({ history: z.object({ epoch: z.string() }) }) })
        .safeParse(JSON.parse(manifest.ok))
      if (!history.success) return fail(invalid('invalid frozen history epoch'))
      const epoch = sessionEpochOf(history.data.head.history.epoch)
      const originals = new Map(source.ok.originals.map(body => [body.digest, body.entry]))
      return succeed({
        manifest: manifest.ok,
        async bodies(digests) {
          const own = new Map<string, string>()
          const history = new Map<string, string>()
          for (const digest of digests) {
            const entry = originals.get(digest)
            if (entry === undefined) own.set(digest, digest)
            else history.set(entry, digest)
          }
          const into = new Map<string, string>()
          const read = await pages(own, ownBodies(options.storage, scope), into)
          if ('failure' in read) return read
          const told = historyBodies(options.storage, scope, epoch)
          const rest = await pages(history, told, into)
          return 'failure' in rest ? rest : succeed(into)
        },
      })
    },
  })
}
