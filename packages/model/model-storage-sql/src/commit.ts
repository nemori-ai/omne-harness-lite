import { randomUUID } from 'node:crypto'
import {
  decodeModelCallId,
  type ModelCallId,
  type ModelFailure,
  type ModelOperationId,
  type VisibleBlock,
} from '@omne-harness/model-contract'
import {
  hasRecoveryWork,
  type Binding,
  type CallDocument,
  type CommandWrite,
  type DispatchDocument,
  type ModelCommandStorage,
  type PendingPage as ScanPage,
  type RunScope,
  type TenantDocuments,
} from '@omne-harness/model/commands'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  commitRejectionNature,
  type CommitRejectReason,
  type CommitResultV2,
  type DomainRef,
  type JsonValue,
  type QueryResultV2,
  type ReceiptV2,
  type SqlIdentity,
  type SqlStorage,
  type TenantDomainLookup,
} from '@omne-harness/sql-contract'
import {
  type ParticipantModule,
  type ParticipantPort,
  type ParticipantReply,
} from '@omne-harness/sql-contract/worker'
import {
  comparePartKeys,
  encodeCallRow,
  encodeDispatchRow,
  encodeOperationRow,
  encodePartRow,
  nextVersion,
  changedCells,
  sameStored,
  type CallRead,
  type Row,
  type RowFailure,
  type StoredPart,
} from './documents.ts'
import {
  HELD_CALLS_SQL,
  domainOf,
  readCall,
  readPending,
  readRequestBody,
  REQUEST_READ_MAX_OUTPUT_BYTES,
  unavailable,
  type CallReadInput,
  type DomainOf,
  type PendingPage,
} from './reads.ts'
import { AdmittedBodies, refOf, type AdmittedBody } from './admitted-bodies.ts'
import { CALL_VIEW_CALL_BYTES, callViewOf, type CallViewBounds } from './call-view.ts'
import { chunkDigest, discardBody, putChunk, writeBody } from './body-facts.ts'
import { RequestBodies, type BodyLimits, type RequestPiece } from './request-body.ts'
import { DISPATCH_FACT_KEPT_COLUMNS, dispatchFactRows } from './dispatch-facts.ts'
import { DISPATCH_FACT_WRITTEN } from './fact-effort-schema.ts'
import { insert, updateCells, upsertRows } from './rows.ts'
import { MODEL_PARTICIPANT, PROTOCOL, TABLES } from './schema.ts'
import { callRowsOf } from './reads.ts'
import { viewedCalls } from './viewed-calls.ts'
import {
  FactError,
  isFactRecord,
  text,
  writeFacts,
  type BodyManifest,
  type WriteFacts,
} from './write-facts.ts'

export const BODY_READ_RESERVE_BYTES = 64 * 1024
export const PART_MERGE_THRESHOLD = 64
export const DEFAULT_ATTEMPT_LIMIT = 8
export const DEFAULT_UNRESOLVED_LIMIT = 1024
const MAX_ATTEMPT_LIMIT = 64

export type ModelStorageLimits = Readonly<{
  tenantResults: number
  requestChunkBytes: number
  requestChunkGraceMs?: number
}>

export const DEFAULT_REQUEST_CHUNK_GRACE_MS = 10 * 60 * 1000

export type SqlModelStorageOptions = Readonly<{
  storage: SqlStorage
  domains: TenantDomainLookup
  combination: Readonly<{ combinationVersion: string; manifestDigest: string }>
  limits: ModelStorageLimits
  /** The execution slot this storage is the writer of; the share is granted to it. */
  slot?: string
  attemptLimit?: number
  unresolvedLimit?: number
  callView?: CallViewBounds
  clock?: () => number
}>

export type SqlModelStorage = ModelCommandStorage &
  Readonly<{
    limits: ModelStorageLimits
    pending: NonNullable<ModelCommandStorage['pending']>
    readCall(input: CallReadInput): Promise<Outcome<CallRead, ModelFailure>>
    readPending(
      input: Readonly<{ tenant: string; after: ModelCallId | null; limit: number }>,
    ): Promise<Outcome<PendingPage, ModelFailure>>
  }>

const DIGEST = /^[0-9a-f]{64}$/

function positive(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new RangeError(`${name} is not a positive safe integer`)
}

function checkOptions(options: SqlModelStorageOptions): Readonly<{
  rounds: number
  unresolved: number
  slot: string
}> {
  const { limits, combination } = options
  positive(limits.tenantResults, 'tenantResults')
  positive(limits.requestChunkBytes, 'requestChunkBytes')
  if (limits.requestChunkGraceMs !== undefined)
    positive(limits.requestChunkGraceMs, 'requestChunkGraceMs')
  if (limits.requestChunkBytes + BODY_READ_RESERVE_BYTES > REQUEST_READ_MAX_OUTPUT_BYTES)
    throw new RangeError('requestChunkBytes exceeds what one model.request read can carry')
  if (typeof combination.combinationVersion !== 'string' || combination.combinationVersion === '')
    throw new TypeError('combinationVersion is empty')
  if (!DIGEST.test(combination.manifestDigest))
    throw new TypeError('manifestDigest is not a lowercase SHA-256')
  const rounds = options.attemptLimit ?? DEFAULT_ATTEMPT_LIMIT
  positive(rounds, 'attemptLimit')
  if (rounds > MAX_ATTEMPT_LIMIT) throw new RangeError('attemptLimit is above 64')
  const unresolved = options.unresolvedLimit ?? DEFAULT_UNRESOLVED_LIMIT
  positive(unresolved, 'unresolvedLimit')
  const slot = options.slot ?? 'local'
  if (typeof slot !== 'string' || slot === '' || slot.length > 64)
    throw new TypeError('slot is not a bounded name')
  return { rounds, unresolved, slot }
}

class ScopeError extends Error {}

type CallScope = RunScope & Readonly<{ call: ModelCallId }>

type Staged =
  | Readonly<{ kind: 'commit'; write: CommandWrite; expected: number | null }>
  | Readonly<{ kind: 'publish'; call: CallDocument; expected: number }>

const stagedCall = (staged: Staged): CallDocument | undefined =>
  staged.kind === 'commit' ? staged.write.call : staged.call
const stagedCallId = (staged: Staged): ModelCallId =>
  staged.kind === 'commit' ? staged.write.binding.call : staged.call.state.call

const noDocuments = (): TenantDocuments => ({ calls: new Map(), operations: new Map() })

// An assumed read is judged by the participant only by a staged write of the call; any other
// answer of that round is given again from a stored read.
const wroteCall = (staged: Staged | null): boolean =>
  staged !== null && (staged.kind === 'commit' ? staged.write.call : staged.call) !== undefined

function admittedBody(tenant: string, staged: Staged): AdmittedBody | null {
  if (staged.kind !== 'commit' || staged.write.body === undefined) return null
  const call = staged.write.call
  if (call === undefined) return null
  return { tenant, call: call.state.call, digest: call.requestDigest, request: staged.write.body }
}

class Attempt {
  staged: Staged | null = null
  private readonly scope: CallScope
  private readonly read: CallRead
  private readonly view: TenantDocuments

  constructor(
    scope: CallScope,
    read: CallRead,
    unresolved: ReadonlyMap<ModelOperationId, Binding>,
  ) {
    this.scope = scope
    this.read = read
    const operations = new Map(unresolved)
    if (read.binding !== null) {
      const { operation, ...base } = read.binding
      operations.set(operation, { ...base, status: 'committed' })
    }
    const calls = new Map<ModelCallId, CallDocument>()
    if (read.record !== undefined) calls.set(scope.call, read.record.document)
    this.view = { calls, operations }
  }

  private check(tenant: string): void {
    if (tenant !== this.scope.tenant) throw new ScopeError('another tenant than the run scope')
  }

  documents(tenant: string): TenantDocuments {
    return tenant === this.scope.tenant ? this.view : noDocuments()
  }

  held(): number {
    return this.read.held
  }

  private stage(staged: Staged, call: ModelCallId): void {
    if (this.staged !== null) throw new ScopeError('a second write in one attempt')
    if (call !== this.scope.call) throw new ScopeError('another call than the run scope')
    this.staged = staged
  }

  private versionOf(expected: CallDocument): number {
    const record = this.read.record
    if (record === undefined || expected !== record.document)
      throw new ScopeError('the expected document is not the one this attempt read')
    return record.version
  }

  commit(tenant: string, write: CommandWrite): 'committed' {
    this.check(tenant)
    if (this.scope.operation === undefined)
      throw new ScopeError('a commit in a run whose scope names no operation')
    if (write.operation !== this.scope.operation)
      throw new ScopeError('another operation than the run scope')
    if (write.call === undefined && write.expected !== undefined)
      throw new ScopeError('a write cannot remove a call')
    if (write.call !== undefined && write.call.state.call !== write.binding.call)
      throw new ScopeError('the binding names another call')
    const expected = write.expected === undefined ? null : this.versionOf(write.expected)
    this.stage({ kind: 'commit', write, expected }, write.binding.call)
    return 'committed'
  }

  publish(tenant: string, call: CallDocument): void {
    this.check(tenant)
    const record = this.read.record
    if (record === undefined) throw new ScopeError('publish of a call this attempt did not read')
    this.stage({ kind: 'publish', call, expected: record.version }, call.state.call)
  }
}

export type PartPlan = Readonly<{ remove: readonly StoredPart[]; insert: readonly StoredPart[] }>

function grows(prior: VisibleBlock, next: VisibleBlock | undefined): boolean {
  if (next === undefined) return false
  if (sameStored(prior, next)) return true
  if (prior.kind !== 'growing' || prior.index !== next.index) return false
  if (next.kind === 'sealed') return true
  return (
    prior.mode === next.mode &&
    prior.content === next.content &&
    (next.mode === 'replace' || next.value.startsWith(prior.value))
  )
}

function fresh(seq: number, position: number, value: VisibleBlock): StoredPart[] {
  if (value.kind === 'sealed')
    return [{ seq, position, part: 0, kind: 'seal', index: value.index, block: value.block }]
  const open: StoredPart = {
    seq,
    position,
    part: 0,
    kind: 'open',
    index: value.index,
    mode: value.mode,
    content: value.content,
  }
  if (value.value === '') return [open]
  return [
    open,
    value.mode === 'append'
      ? { seq, position, part: 1, kind: 'append', delta: value.value }
      : { seq, position, part: 1, kind: 'replace', value: value.value },
  ]
}

function step(
  seq: number,
  position: number,
  rows: readonly StoredPart[],
  prior: VisibleBlock | undefined,
  next: VisibleBlock,
): PartPlan {
  if (prior === undefined) return { remove: [], insert: fresh(seq, position, next) }
  if (sameStored(prior, next)) return { remove: [], insert: [] }
  const part = rows.reduce((last, row) => Math.max(last, row.part + 1), 0)
  if (next.kind === 'sealed')
    return {
      remove: rows,
      insert: [{ seq, position, part, kind: 'seal', index: next.index, block: next.block }],
    }
  if (next.mode === 'append' && prior.kind === 'growing')
    return {
      remove: [],
      insert: [
        {
          seq,
          position,
          part,
          kind: 'append',
          delta: next.value.slice(prior.value.length),
        },
      ],
    }
  return {
    remove: rows.filter(row => row.kind === 'replace'),
    insert: [{ seq, position, part, kind: 'replace', value: next.value }],
  }
}

function bound(stored: readonly StoredPart[], plan: PartPlan): PartPlan {
  const removed = new Set(plan.remove)
  let insert = [...plan.insert]
  const remove = [...plan.remove]
  const blocks = new Set(insert.map(part => `${part.seq}:${part.position}`))
  for (const key of blocks) {
    const growth = [...stored.filter(part => !removed.has(part)), ...insert]
      .filter((part): part is StoredPart & { kind: 'append' } => part.kind === 'append')
      .filter(part => `${part.seq}:${part.position}` === key)
      .sort(comparePartKeys)
    const first = growth[0]
    if (first === undefined || growth.length < PART_MERGE_THRESHOLD) continue
    const folded = new Set<StoredPart>(growth)
    remove.push(...stored.filter(part => folded.has(part)))
    insert = [
      ...insert.filter(part => !folded.has(part)),
      { ...first, delta: growth.map(part => part.delta).join('') },
    ]
  }
  return { remove, insert }
}

export function planParts(
  stored: readonly StoredPart[],
  before: readonly DispatchDocument[],
  after: readonly DispatchDocument[],
): PartPlan {
  const remove: StoredPart[] = stored.filter(part => part.seq >= after.length)
  const insert: StoredPart[] = []
  after.forEach((dispatch, seq) => {
    const rows = stored.filter(part => part.seq === seq)
    const prior = before[seq]?.blocks ?? []
    const next = dispatch.blocks
    if (prior.some((block, at) => !grows(block, next[at]))) {
      remove.push(...rows)
      next.forEach((block, position) => insert.push(...fresh(seq, position, block)))
      return
    }
    next.forEach((block, position) => {
      const planned = step(
        seq,
        position,
        rows.filter(row => row.position === position),
        prior[position],
        block,
      )
      remove.push(...planned.remove)
      insert.push(...planned.insert)
    })
  })
  return bound(stored, { remove, insert })
}

class EncodeError extends Error {
  readonly failure: RowFailure

  constructor(failure: RowFailure) {
    super(`${failure.field}: ${failure.reason}`)
    this.failure = failure
  }
}

function must<T>(result: Outcome<T, RowFailure>): T {
  if ('failure' in result) throw new EncodeError(result.failure)
  return result.ok
}

type DispatchWrites = Readonly<{ whole: Row[]; changes: Row[]; touched: Row[] }>

function changedDispatches(
  tenant: string,
  call: ModelCallId,
  before: readonly DispatchDocument[],
  after: readonly DispatchDocument[],
): DispatchWrites {
  const writes: DispatchWrites = { whole: [], changes: [], touched: [] }
  after.forEach((dispatch, seq) => {
    const next = must(encodeDispatchRow(tenant, call, seq, dispatch))
    const prior = before[seq]
    const old = prior === undefined ? null : encodeDispatchRow(tenant, call, seq, prior)
    if (old !== null && 'ok' in old) {
      if (sameStored(old.ok, next)) return
      writes.changes.push(changedCells(TABLES.dispatch, old.ok, next))
    } else writes.whole.push(next)
    writes.touched.push(next)
  })
  return writes
}

function callRowOf(
  tenant: string,
  expected: number | null,
  call: CallDocument,
  read: CallRead,
): Row {
  const next = must(encodeCallRow(tenant, nextVersion(expected), call, hasRecoveryWork(call)))
  const stored = read.record?.document
  if (expected === null || stored === undefined) return next
  const prior = encodeCallRow(tenant, expected, stored, hasRecoveryWork(stored))
  return 'ok' in prior ? changedCells(TABLES.call, prior.ok, next) : next
}

function factsOf(
  tenant: string,
  staged: Staged,
  read: CallRead,
  slot: string,
  share: number,
  body: BodyManifest | null,
): Readonly<Record<string, JsonValue>> {
  const call = stagedCall(staged)
  const callId = stagedCallId(staged)
  const { expected } = staged
  const before = read.record?.document.dispatches ?? []
  const plan = planParts(read.record?.parts ?? [], before, call?.dispatches ?? [])
  const dispatches = changedDispatches(tenant, callId, before, call?.dispatches ?? [])
  return {
    intent: 'write',
    tenant,
    call: callId,
    expected,
    row: call === undefined ? null : callRowOf(tenant, expected, call, read),
    dispatches: dispatches.whole,
    dispatchChanges: dispatches.changes,
    dispatchFacts: dispatchFactRows(tenant, call, dispatches.touched),
    removeParts: plan.remove.map(part => ({
      seq: part.seq,
      block: part.position,
      part: part.part,
    })),
    parts: plan.insert.map(part => must(encodePartRow(tenant, callId, part))),
    binding:
      staged.kind === 'commit'
        ? must(encodeOperationRow(tenant, staged.write.operation, staged.write.binding))
        : null,
    slot,
    share: expected === null && call !== undefined ? share : null,
    body,
  }
}

function encodedFacts(
  tenant: string,
  staged: Staged,
  read: CallRead,
  slot: string,
  share: number,
  body: BodyManifest | null,
): Outcome<Readonly<Record<string, JsonValue>>, ModelFailure> {
  try {
    return succeed(factsOf(tenant, staged, read, slot, share, body))
  } catch (error) {
    if (!(error instanceof EncodeError)) throw error
    return fail({ kind: 'invalid', field: error.failure.field, reason: error.failure.reason })
  }
}

const RETRIED: readonly string[] = ['version', 'operation-bound', 'call-exists', 'chunks-missing']

type Step = Readonly<{ kind: 'done'; failure: ModelFailure | null }> | Readonly<{ kind: 'again' }>

type Target = Readonly<{
  identity: SqlIdentity
  saw?: (outcome: CommitResultV2['kind']) => void
  next?: () => Target
}>

function spent(result: CommitResultV2): boolean {
  if (result.kind === 'rolled_back') return result.recalled
  return result.kind === 'identity_conflict' && result.existing.kind === 'rolled_back'
}

function generationOutcome(result: CommitResultV2): CommitResultV2['kind'] {
  return result.kind === 'identity_conflict' ? result.existing.kind : result.kind
}

function afterRollback(receipt: ReceiptV2): Step {
  const stop = receipt.responses[receipt.responses.length - 1]?.reply
  if (stop?.kind === 'conflict') {
    const reason = isFactRecord(stop.basis) ? stop.basis['reason'] : undefined
    if (typeof reason === 'string' && RETRIED.includes(reason)) return { kind: 'again' }
    if (reason === 'share-full')
      return {
        kind: 'done',
        failure: {
          kind: 'unavailable',
          dependency: 'model-capacity',
          diagnostic: 'the tenant share is full at the commit',
        },
      }
  }
  return {
    kind: 'done',
    failure: unavailable(`the model participant stopped the commit: ${stop?.kind ?? 'none'}`),
  }
}

function rejected(reason: CommitRejectReason): ModelFailure {
  return commitRejectionNature(reason) === 'temporary'
    ? unavailable(`storage rejected the commit: ${reason}`)
    : { kind: 'invalid', field: 'storage', reason }
}

class Generations {
  private readonly rolledBack = new Map<string, number>()

  first(key: string): number {
    return (this.rolledBack.get(key) ?? 0) + 1
  }

  saw(key: string, at: number, outcome: CommitResultV2['kind'] | QueryResultV2['kind']): void {
    if (outcome === 'committed') this.rolledBack.delete(key)
    else if (outcome === 'rolled_back' && at >= this.first(key)) this.rolledBack.set(key, at)
  }
}

class Unresolved {
  private readonly tenants = new Map<string, Map<ModelOperationId, Binding>>()
  private readonly limit: number

  constructor(limit: number) {
    this.limit = limit
  }

  full(tenant: string, operation: ModelOperationId): boolean {
    const kept = this.tenants.get(tenant)
    return kept !== undefined && !kept.has(operation) && kept.size >= this.limit
  }

  of(tenant: string): ReadonlyMap<ModelOperationId, Binding> {
    return new Map(this.tenants.get(tenant) ?? [])
  }

  callsAfter(tenant: string, after: ModelCallId | null): ModelCallId[] {
    const calls = [...(this.tenants.get(tenant)?.values() ?? [])].map(binding => binding.call)
    return [...new Set(calls)].filter(call => after === null || call > after).sort()
  }

  add(tenant: string, operation: ModelOperationId, binding: Binding): void {
    const kept = this.tenants.get(tenant) ?? new Map<ModelOperationId, Binding>()
    kept.set(operation, binding)
    this.tenants.set(tenant, kept)
  }

  remove(tenant: string, operation: ModelOperationId): void {
    const kept = this.tenants.get(tenant)
    kept?.delete(operation)
    if (kept?.size === 0) this.tenants.delete(tenant)
  }
}

function mergePending(
  stored: PendingPage,
  unknown: readonly ModelCallId[],
  limit: number,
): ScanPage {
  const bound = stored.next
  const merged = [...new Set([...stored.calls, ...unknown])]
    .sort()
    .filter(call => bound === null || call <= bound)
  const calls = merged.slice(0, limit)
  const more = bound !== null || merged.length > limit
  return { calls, next: more ? (calls[calls.length - 1] ?? null) : null }
}

type Settled<T> =
  | Readonly<{ kind: 'done'; outcome: Outcome<T, ModelFailure> }>
  | Readonly<{ kind: 'again' }>
const AGAIN: Settled<never> = { kind: 'again' }
const done = <T>(outcome: Outcome<T, ModelFailure>): Settled<T> => ({ kind: 'done', outcome })

const withoutReceipt = (domain: DomainRef, operation: string, key: string): SqlIdentity => ({
  scope: domain.scope,
  transactionDomain: domain.transactionDomain,
  operation,
  protocolVersion: '2',
  operationKey: key,
  recall: 'never',
})
const generation = (domain: DomainRef, operation: ModelOperationId, at: number): SqlIdentity =>
  withoutReceipt(domain, operation, `${operation}#${at}`)

const generationsKey = (domain: DomainRef, operation: ModelOperationId): string =>
  JSON.stringify([
    domain.scope.kind === 'tenant' ? domain.scope.tenant : null,
    domain.transactionDomain,
    operation,
  ])

const bodyLimits = (options: SqlModelStorageOptions): BodyLimits => ({
  bytes: options.limits.requestChunkBytes,
  graceMs: options.limits.requestChunkGraceMs ?? DEFAULT_REQUEST_CHUNK_GRACE_MS,
  clock: options.clock ?? Date.now,
})

const releasedBy = (tenant: string, staged: Staged) =>
  stagedCall(staged)?.request === null ? { tenant, call: stagedCallId(staged) } : null

export function createSqlModelStorage(options: SqlModelStorageOptions): SqlModelStorage {
  const { rounds, unresolved: unresolvedLimit, slot } = checkOptions(options)
  const { storage, domains, combination, limits } = options
  const viewed = viewedCalls(storage, callViewOf(storage, options.callView))
  const unresolved = new Unresolved(unresolvedLimit)
  const generations = new Generations()
  const swept = new Set<string>()
  const admittedBodies = new AdmittedBodies()
  const bodies = new RequestBodies(bodyLimits(options), chunkDigest)
  let current: Attempt | null = null

  const active = (): Attempt => {
    if (current === null) throw new ScopeError('the storage is used outside a scoped run')
    return current
  }

  async function settled(domain: DomainRef, operation: ModelOperationId): Promise<boolean> {
    const at = generations.first(generationsKey(domain, operation))
    return (await storage.query(generation(domain, operation, at))).kind === 'settled'
  }

  async function settleUnresolved(domain: DomainRef, scope: CallScope): Promise<void> {
    for (const [operation, binding] of unresolved.of(scope.tenant)) {
      if (binding.call !== scope.call) continue
      if (await settled(domain, operation)) unresolved.remove(scope.tenant, operation)
    }
  }

  function runWork<T>(
    work: () => Outcome<T, ModelFailure>,
    attempt: Attempt | null,
  ): Outcome<T, ModelFailure> {
    current = attempt
    try {
      return work()
    } catch (error) {
      if (error instanceof ScopeError) return fail(unavailable(`storage scope: ${error.message}`))
      throw error
    } finally {
      current = null
    }
  }

  function unknownStep(tenant: string, staged: Staged): Step {
    if (staged.kind === 'publish')
      return { kind: 'done', failure: unavailable('the read progress commit is unknown') }
    const { operation, binding } = staged.write
    unresolved.add(tenant, operation, { ...binding, status: 'unknown', effect: 'applied' })
    return { kind: 'done', failure: { kind: 'commit-unknown', operation } }
  }

  function identityFor(domain: DomainRef, tenant: string, staged: Staged): Target | Step {
    if (staged.kind === 'publish') {
      const operation = `${staged.call.state.call}#read`
      return { identity: withoutReceipt(domain, operation, `${operation}@${staged.expected}`) }
    }
    const { operation } = staged.write
    if (unresolved.full(tenant, operation))
      return { kind: 'done', failure: unavailable('too many operations with an unknown outcome') }
    const key = generationsKey(domain, operation)
    if (unresolved.of(tenant).has(operation)) return unknownStep(tenant, staged)
    return generationTarget(domain, operation, key, generations.first(key))
  }

  function generationTarget(
    domain: DomainRef,
    operation: ModelOperationId,
    key: string,
    at: number,
  ): Target {
    return {
      identity: generation(domain, operation, at),
      saw: outcome => generations.saw(key, at, outcome),
      next: () => generationTarget(domain, operation, key, at + 1),
    }
  }

  function afterCommit(
    result: CommitResultV2,
    tenant: string,
    staged: Staged,
    generational: boolean,
  ): Step {
    switch (result.kind) {
      case 'committed':
        return generational && result.recalled ? { kind: 'again' } : { kind: 'done', failure: null }
      case 'rolled_back':
        return afterRollback(result)
      case 'identity_conflict':
        return { kind: 'again' }
      case 'unknown':
        return unknownStep(tenant, staged)
      case 'rejected_before_accept':
        return result.reason === 'writer_not_current'
          ? unknownStep(tenant, staged)
          : { kind: 'done', failure: rejected(result.reason) }
    }
  }

  async function commitStaged(
    domain: DomainRef,
    tenant: string,
    staged: Staged,
    read: CallRead,
  ): Promise<Step> {
    const admitted = admittedBody(tenant, staged)
    if (admitted === null) return commitFacts(domain, tenant, staged, read, null)
    // Before a tenant's first admission in this process, delete the chunk lists no call owns: one
    // process writes the database, so none is in flight. A sweep that did not commit runs again.
    const sweep = !swept.has(tenant)
    const { uploads, manifest } = bodies.plan(tenant, admitted, sweep)
    const total = manifest.chunks.length
    const written =
      uploads.length === 0 ? null : await putBody(domain, admitted, total, uploads, sweep)
    const step: Step =
      written !== null
        ? { kind: 'done', failure: written }
        : await commitFacts(domain, tenant, staged, read, manifest)
    const committed = step.kind === 'done' && step.failure === null
    bodies.settled(tenant, manifest.chunks, committed)
    if (committed) swept.add(tenant)
    else if (uploads.length > 0)
      await bodyCommit(domain, tenant, admitted.call, {
        intent: 'body-discard',
        ...refOf(admitted),
      })
    return step
  }

  async function commitFacts(
    domain: DomainRef,
    tenant: string,
    staged: Staged,
    read: CallRead,
    body: BodyManifest | null,
  ): Promise<Step> {
    const facts = encodedFacts(tenant, staged, read, slot, limits.tenantResults, body)
    if ('failure' in facts) return { kind: 'done', failure: facts.failure }
    const first = identityFor(domain, tenant, staged)
    if ('kind' in first) return first
    for (let target = first; ;) {
      const result = await viewed.commit(domain, tenant, stagedCallId(staged), {
        identity: target.identity,
        ...combination,
        commands: [{ participant: MODEL_PARTICIPANT, facts: facts.ok }],
      })
      target.saw?.(generationOutcome(result))
      if (target.next === undefined || !spent(result))
        return afterCommit(result, tenant, staged, target.next !== undefined)
      target = target.next()
    }
  }

  async function bodyCommit(
    domain: DomainRef,
    tenant: string,
    call: ModelCallId,
    facts: Readonly<Record<string, JsonValue>>,
  ): Promise<CommitResultV2> {
    const operation = `${call}#body`
    return viewed.commit(domain, tenant, call, {
      identity: withoutReceipt(domain, operation, `${operation}@${randomUUID()}`),
      ...combination,
      commands: [{ participant: MODEL_PARTICIPANT, facts }],
    })
  }

  async function putBody(
    domain: DomainRef,
    body: AdmittedBody,
    total: number,
    missing: readonly RequestPiece[],
    sweep: boolean,
  ): Promise<ModelFailure | null> {
    for (const [at, piece] of missing.entries()) {
      const result = await bodyCommit(domain, body.tenant, body.call, {
        intent: 'body-chunk',
        ...refOf(body),
        seq: piece.seq,
        total,
        chunk: piece.chunk,
        body: piece.text,
        sweep: sweep && at === 0,
      })
      if (result.kind === 'committed') {
        if (at === 0) swept.add(body.tenant)
        continue
      }
      if (result.kind === 'rejected_before_accept' && result.reason !== 'writer_not_current')
        return rejected(result.reason)
      return unavailable(`the request body write did not commit: ${result.kind}`)
    }
    return null
  }

  async function attempt<T>(
    work: () => Outcome<T, ModelFailure>,
    scope: CallScope,
    domain: DomainOf,
    assume: boolean,
  ): Promise<Settled<T>> {
    const ready = domain.kind === 'ready' ? domain.domain : null
    if (ready !== null) await settleUnresolved(ready, scope)
    const { read, assumed } = await viewed.readFor(domain, scope, assume)
    if ('failure' in read) return done(read)
    if (read.ok.binding !== null) unresolved.remove(scope.tenant, read.ok.binding.operation)
    const face = new Attempt(scope, read.ok, unresolved.of(scope.tenant))
    const outcome = runWork(work, face)
    const staged = face.staged
    if (staged === null || (assumed && !wroteCall(staged))) return assumed ? AGAIN : done(outcome)
    if (ready === null) return done(fail(unavailable('the tenant has no registered domain')))
    const settled = await admittedBodies.around(
      admittedBody(scope.tenant, staged),
      releasedBy(scope.tenant, staged),
      () => commitStaged(ready, scope.tenant, staged, read.ok),
    )
    if (settled.kind === 'again') return settled
    return done(settled.failure === null ? outcome : fail(settled.failure))
  }

  async function run<T>(
    work: () => Outcome<T, ModelFailure>,
    scope?: RunScope,
  ): Promise<Outcome<T, ModelFailure>> {
    if (scope === undefined) return runWork(work, null)
    const { call } = scope
    if (call === undefined)
      return fail(unavailable('a run of this storage reads one call; the scope names none'))
    const domain = await domainOf(domains, scope.tenant)
    if ('failure' in domain) return domain
    for (let round = 1; round <= rounds; round += 1) {
      const settled = await attempt(work, { ...scope, call }, domain.ok, round === 1)
      if (settled.kind === 'done') return settled.outcome
    }
    return fail(unavailable('every attempt of the run met a newer write'))
  }

  async function pending(
    tenant: string,
    after: string | null,
    limit: number,
  ): Promise<Outcome<ScanPage, ModelFailure>> {
    const from = after === null ? null : decodeModelCallId(after)
    if (from !== null && 'failure' in from)
      return fail({ kind: 'invalid', field: 'after', reason: 'scan-cursor' })
    const start = from === null ? null : from.ok
    const domain = await domainOf(domains, tenant)
    if ('failure' in domain) return domain
    const stored = await readPending(storage, domain.ok, { tenant, after: start, limit })
    if ('failure' in stored) return stored
    return succeed(mergePending(stored.ok, unresolved.callsAfter(tenant, start), limit))
  }

  return {
    limits,
    run,
    documents: tenant => active().documents(tenant),
    held: () => active().held(),
    readBody: async (tenant, call) => {
      const kept = admittedBodies.take({ tenant, call })
      if (kept !== undefined) return succeed(kept)
      const domain = await domainOf(domains, tenant)
      return 'failure' in domain ? domain : readRequestBody(storage, domain.ok, { tenant, call })
    },
    commit: (tenant, write) => active().commit(tenant, write),
    publish: (tenant, call) => active().publish(tenant, call),
    pending,
    async readCall(input) {
      const domain = await domainOf(domains, input.tenant)
      return 'failure' in domain ? domain : readCall(storage, domain.ok, input)
    },
    async readPending(input) {
      const domain = await domainOf(domains, input.tenant)
      return 'failure' in domain ? domain : readPending(storage, domain.ok, input)
    },
  }
}

const stop = (reason: string): ParticipantReply => ({ kind: 'conflict', basis: { reason } })

/**

 A slot admits against its own grant: the tenant's share split per slot, minus what it promised
 back and what it holds now. A database that never asked keeps the whole share, so one slot behaves
 as before the split; a grant below the share leaves the rest for other slots to ask for.
 */
function overShare(port: ParticipantPort, tenant: string, slot: string, share: number): boolean {
  port.execute(
    'INSERT OR IGNORE INTO md_quota (tenant, slot, allocated, promised) VALUES (?, ?, ?, 0)',
    [tenant, slot, BigInt(share)],
  )
  const row = port.execute(
    'SELECT allocated, promised FROM md_quota WHERE tenant = ? AND slot = ? LIMIT 1',
    [tenant, slot],
  ).rows[0]
  const allocated = row?.[0]
  const promised = row?.[1]
  if (typeof allocated !== 'bigint' && typeof allocated !== 'number')
    throw new Error('the allocation is not an integer')
  if (typeof promised !== 'bigint' && typeof promised !== 'number')
    throw new Error('the promise count is not an integer')
  const held = port.execute(HELD_CALLS_SQL, [tenant]).rows[0]?.[0] ?? 0
  if (typeof held !== 'number' && typeof held !== 'bigint')
    throw new Error('the held count is not an integer')
  return BigInt(held) + BigInt(promised) > BigInt(allocated)
}

function writeCall(port: ParticipantPort, facts: WriteFacts): string | null {
  const { expected, row } = facts
  if (row === null) return null
  if (expected === null)
    return insert(port, TABLES.call, row, 'ON CONFLICT (tenant, call) DO NOTHING') === 1n
      ? null
      : 'call-exists'
  return updateCells(port, TABLES.call, row, ' AND row_version = ?', [BigInt(expected)]) === 1n
    ? null
    : 'version'
}

function writeChildren(port: ParticipantPort, facts: WriteFacts): string | null {
  const { tenant, call } = facts
  upsertRows(port, TABLES.dispatch, facts.dispatches)
  for (const change of facts.dispatchChanges)
    if (updateCells(port, TABLES.dispatch, change, '', []) !== 1n) return 'dispatch-missing'
  upsertRows(port, DISPATCH_FACT_WRITTEN, facts.dispatchFacts, DISPATCH_FACT_KEPT_COLUMNS)
  for (const key of facts.removeParts)
    port.execute(
      'DELETE FROM md_part WHERE tenant = ? AND call = ? AND seq = ? AND block = ? AND part = ?',
      [tenant, call, BigInt(key.seq), BigInt(key.block), BigInt(key.part)],
    )
  for (const item of facts.parts) insert(port, TABLES.part, item, '')
  return null
}

function write(port: ParticipantPort, facts: WriteFacts): ParticipantReply {
  const bound =
    facts.binding === null ||
    insert(port, TABLES.operation, facts.binding, 'ON CONFLICT (tenant, operation) DO NOTHING') ===
      1n
  if (!bound) return stop('operation-bound')
  const refused = writeCall(port, facts)
  if (refused !== null) return stop(refused)
  const missing = writeChildren(port, facts)
  if (missing !== null) return stop(missing)
  const body = writeBody(port, facts)
  if (body !== null) return stop(body)
  if (facts.share !== null && overShare(port, facts.tenant, facts.slot, facts.share))
    return stop('share-full')
  return { kind: 'participated', response: { version: nextVersion(facts.expected) } }
}

function withView(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
  reply: ParticipantReply,
): ParticipantReply {
  const { tenant, call } = facts
  if (reply.kind !== 'participated' || typeof tenant !== 'string' || typeof call !== 'string')
    return reply
  const view = callRowsOf(port, tenant, call, null)
  const text = view === 'over-bound' ? null : JSON.stringify(view)
  if (text === null || text.length > CALL_VIEW_CALL_BYTES) return reply
  return { ...reply, carried: text }
}

const applied = (
  port: ParticipantPort,
  tenant: string,
  slot: string,
  kind: string,
  message: string,
): boolean =>
  port.execute(
    'SELECT 1 FROM md_quota_message WHERE tenant = ? AND slot = ? AND kind = ? AND message = ? LIMIT 1',
    [tenant, slot, kind, message],
  ).rows.length > 0

function remember(
  port: ParticipantPort,
  tenant: string,
  slot: string,
  kind: string,
  message: string,
): void {
  port.execute('INSERT INTO md_quota_message (tenant, slot, kind, message) VALUES (?, ?, ?, ?)', [
    tenant,
    slot,
    kind,
    message,
  ])
}

function number(facts: Readonly<Record<string, JsonValue>>, name: string, least: number): number {
  const value = facts[name]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < least)
    throw new FactError(name)
  return value
}

/** A slot asks the tenant for one more permit, once per message number. */
function quotaAsk(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  const tenant = text(facts['tenant'], 'tenant')
  const slot = text(facts['slot'], 'slot')
  const message = text(facts['message'], 'message')
  const share = number(facts, 'share', 1)
  if (applied(port, tenant, slot, 'ask', message))
    return { kind: 'participated', response: { applied: false } }
  const row =
    port.execute('SELECT coalesce(sum(allocated), 0) FROM md_quota WHERE tenant = ?', [tenant])
      .rows[0]?.[0] ?? 0n
  port.execute(
    'INSERT OR IGNORE INTO md_quota (tenant, slot, allocated, promised) VALUES (?, ?, 0, 0)',
    [tenant, slot],
  )
  const total = typeof row === 'bigint' || typeof row === 'number' ? BigInt(row) : 0n
  if (total < BigInt(share))
    port.execute('UPDATE md_quota SET allocated = allocated + 1 WHERE tenant = ? AND slot = ?', [
      tenant,
      slot,
    ])
  remember(port, tenant, slot, 'ask', message)
  return { kind: 'participated', response: { applied: true } }
}

/** The tenant takes back one permit, once per message number; the slot already promised it. */
function quotaGive(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  const tenant = text(facts['tenant'], 'tenant')
  const slot = text(facts['slot'], 'slot')
  const message = text(facts['message'], 'message')
  if (applied(port, tenant, slot, 'give', message))
    return { kind: 'participated', response: { applied: false } }
  port.execute(
    'INSERT OR IGNORE INTO md_quota (tenant, slot, allocated, promised) VALUES (?, ?, 0, 0)',
    [tenant, slot],
  )
  port.execute(
    'UPDATE md_quota SET allocated = max(allocated - 1, 0) WHERE tenant = ? AND slot = ?',
    [tenant, slot],
  )
  remember(port, tenant, slot, 'give', message)
  return { kind: 'participated', response: { applied: true } }
}

/** The slot records a permit it no longer needs, before it tells the tenant. */
function quotaPromise(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  const tenant = text(facts['tenant'], 'tenant')
  const slot = text(facts['slot'], 'slot')
  const message = text(facts['message'], 'message')
  if (applied(port, tenant, slot, 'give', message))
    return { kind: 'participated', response: { applied: false } }
  const row = port.execute(
    'SELECT allocated, promised FROM md_quota WHERE tenant = ? AND slot = ? LIMIT 1',
    [tenant, slot],
  ).rows[0]
  if (row === undefined) return stop('quota-missing')
  const held = port.execute(HELD_CALLS_SQL, [tenant]).rows[0]?.[0] ?? 0
  if (
    BigInt(row[0] as bigint | number) -
      BigInt(row[1] as bigint | number) -
      BigInt(held as bigint | number) <=
    0n
  )
    return stop('quota-busy')
  port.execute('UPDATE md_quota SET promised = promised + 1 WHERE tenant = ? AND slot = ?', [
    tenant,
    slot,
  ])
  remember(port, tenant, slot, 'give', message)
  return { kind: 'participated', response: { applied: true } }
}

const participant: ParticipantModule = {
  participant: MODEL_PARTICIPANT,
  protocol: PROTOCOL,
  execute(facts, port) {
    try {
      switch (facts['intent']) {
        case 'write':
          return withView(port, facts, write(port, writeFacts(facts)))
        case 'body-chunk':
          return withView(port, facts, putChunk(port, facts))
        case 'body-discard':
          return withView(port, facts, discardBody(port, facts))
        case 'quota-ask':
          return quotaAsk(port, facts)
        case 'quota-give':
          return quotaGive(port, facts)
        case 'quota-promise':
          return quotaPromise(port, facts)
        default:
          return { kind: 'unsupported', basis: { reason: 'the facts name no known intent' } }
      }
    } catch (error) {
      if (error instanceof FactError)
        return { kind: 'unsupported', basis: { reason: error.message } }
      throw error
    }
  },
}
export default participant
