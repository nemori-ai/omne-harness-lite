import {
  combinationManifest,
  manifestDigest,
  type CombinationRegistrationV2,
  type RegisterRejectReason,
  type RegisterResultV2,
  type SqlStorage,
  type StorageScope,
} from '@omne-harness/sql-contract'
import { type Core, sameScope } from './core.ts'
import type { Acquired } from './admission.ts'
import type { Granted } from './waiting.ts'
import { NO_SLOT, type Hold, type OpenOutcome, type ReadyDomain } from './domains.ts'
import { DOMAIN_BYTES, decodeScope, isDigest, isName, refusedText } from './fields.ts'
import type { RegisterBatchReply, RegisterReply, RegistrationSpec } from './worker/protocol.ts'
import { observeReply, WorkerExited } from './writer-client.ts'

type Judged =
  | Readonly<{ kind: 'rejected'; reason: RegisterRejectReason }>
  | Readonly<{ kind: 'accepted'; spec: RegistrationSpec; transactionDomain: string }>

function judge(core: Core, input: CombinationRegistrationV2): Judged {
  const rejected = (reason: RegisterRejectReason): Judged => ({ kind: 'rejected', reason })
  if (core.lifecycle.closing) return rejected('closing')
  const scope = decodeScope((input as Partial<CombinationRegistrationV2> | null)?.scope)
  const names: unknown = input?.participants
  const namesOk =
    Array.isArray(names) &&
    names.every(name => typeof name === 'string' && (name === '' || isName(name)))
  if (
    scope === null ||
    !isName(input.transactionDomain, DOMAIN_BYTES) ||
    !isName(input.combinationVersion) ||
    !isDigest(input.manifestDigest) ||
    !namesOk
  )
    return rejected('field_missing')
  const participants = names as string[]
  if (participants.length === 0 || participants.includes('')) return rejected('participant_empty')
  if (new Set(participants).size !== participants.length) return rejected('participant_repeated')
  const judged = combinationManifest({ catalog: core.catalog, participants })
  if (judged.kind === 'material_unavailable') return rejected('material_unavailable')
  if (judged.kind === 'combination_invalid') return rejected('combination_invalid')
  if (manifestDigest(judged.manifest) !== input.manifestDigest) return rejected('manifest_mismatch')
  return {
    kind: 'accepted',
    transactionDomain: input.transactionDomain,
    spec: {
      scope,
      combinationVersion: input.combinationVersion,
      manifestDigest: input.manifestDigest,
      participants: [...participants].sort(),
    },
  }
}

type BatchOutcome =
  | Readonly<{ kind: 'reply'; reply: RegisterReply }>
  | Readonly<{ kind: 'rejected'; reason: RegisterRejectReason; diagnostic?: string }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>
  | Readonly<{ kind: 'error'; error: unknown }>

type BatchItem = Readonly<{
  spec: RegistrationSpec
  unhold: Hold
  resolve: (outcome: BatchOutcome) => void
  expire: (diagnostic: string) => void
}>

type BatchQueue = {
  readonly grant: Acquired | Promise<Acquired>
  readonly items: BatchItem[]
  scheduled: boolean
}

function sendBatch(
  core: Core,
  entry: ReadyDomain,
  registrations: readonly RegistrationSpec[],
  readersPaused: boolean,
  onExpire: () => void,
): Promise<RegisterBatchReply> {
  return observeReply(
    () =>
      entry.client.request<RegisterBatchReply>({
        kind: 'register_batch',
        registrations,
        readersPaused,
      }),
    core.replyObservationMs,
    onExpire,
  )
}

function replyOutcome(reply: RegisterReply | undefined): BatchOutcome {
  return {
    kind: 'reply',
    reply: reply ?? { kind: 'unknown', diagnostic: 'provider_error' },
  }
}

function resolveEnsureFailure(item: BatchItem, outcome: OpenOutcome): boolean {
  if (outcome.kind === 'closing') {
    item.resolve({ kind: 'unknown', diagnostic: 'withdrawn_before_start' })
    return true
  }
  if (outcome.kind === 'unknown') {
    item.resolve({ kind: 'unknown', diagnostic: outcome.diagnostic })
    return true
  }
  if (outcome.kind === 'quarantined') {
    item.resolve({ kind: 'rejected', reason: 'domain_quarantined' })
    return true
  }
  if (outcome.kind !== 'ready') {
    const said = outcome.kind === 'failed' ? { diagnostic: outcome.diagnostic } : {}
    item.resolve({ kind: 'rejected', reason: 'domain_unavailable', ...said })
    return true
  }
  return false
}

function resolveReadyIssue(core: Core, item: BatchItem, ready: ReadyDomain): boolean {
  if (!sameScope(ready.scope, item.spec.scope)) {
    item.resolve({ kind: 'rejected', reason: 'domain_occupied' })
    return true
  }
  if (core.lifecycle.closing) {
    item.resolve({ kind: 'unknown', diagnostic: 'withdrawn_before_start' })
    return true
  }
  if (ready.wal.state === 'write-stopped') {
    item.resolve({ kind: 'rejected', reason: 'domain_unavailable' })
    return true
  }
  return false
}

async function prepareBatch(
  core: Core,
  domain: string,
  items: readonly BatchItem[],
): Promise<Readonly<{ entry: ReadyDomain; active: BatchItem[] }> | null> {
  let entry: ReadyDomain | null = null
  let refused: OpenOutcome | null = null
  const active: BatchItem[] = []
  for (const item of items) {
    // What a system domain keeps rests on facts other owners answered; asked before a new one is made.
    if (item.spec.scope.kind === 'system' && core.durability.anyBroken() !== null) {
      item.resolve({ kind: 'rejected', reason: 'domain_quarantined' })
      continue
    }
    // Asked once: a later item may have come to a writer told to leave, which these here still hold.
    if (entry === null) {
      const outcome: OpenOutcome =
        refused ?? (await core.domains.ensure(domain, item.spec, item.unhold))
      if (outcome === NO_SLOT) refused = outcome
      if (resolveEnsureFailure(item, outcome)) continue
      if (outcome.kind !== 'ready') continue
      entry = outcome.entry
      if (outcome.created === item.spec) {
        item.resolve({ kind: 'reply', reply: { kind: 'registered' } })
        continue
      }
    }
    if (resolveReadyIssue(core, item, entry)) continue
    core.memo.doubt(entry)
    active.push(item)
  }
  return entry === null || active.length === 0 ? null : { entry, active }
}

function pendingPositionsOf(replies: readonly RegisterReply[]): number[] {
  const positions: number[] = []
  replies.forEach((reply, position) => {
    if (reply.kind === 'migration_pending') positions.push(position)
  })
  return positions
}

function resolveFirstReplies(
  active: readonly BatchItem[],
  firstReplies: readonly RegisterReply[],
): void {
  active.forEach((item, position) => item.resolve(replyOutcome(firstReplies[position])))
}

function resolveClosingItems(
  active: readonly BatchItem[],
  firstReplies: readonly RegisterReply[],
  pendingPositions: readonly number[],
): void {
  const pending = new Set(pendingPositions)
  active.forEach((item, position) => {
    if (pending.has(position)) {
      item.resolve({ kind: 'unknown', diagnostic: 'withdrawn_before_start' })
      return
    }
    item.resolve(replyOutcome(firstReplies[position]))
  })
}

async function sendPendingBatch(
  core: Core,
  entry: ReadyDomain,
  active: readonly BatchItem[],
  firstReplies: readonly RegisterReply[],
  pendingPositions: readonly number[],
): Promise<void> {
  const pendingItems = pendingPositions.map(position => active[position]!)
  const second = await sendBatch(
    core,
    entry,
    pendingItems.map(item => item.spec),
    true,
    () => {
      for (const item of pendingItems) item.expire('reply_wait_expired')
    },
  )
  pendingItems.forEach((item, position) => item.resolve(replyOutcome(second.replies[position])))
  active.forEach((item, position) => {
    if (pendingPositions.includes(position)) return
    item.resolve(replyOutcome(firstReplies[position]))
  })
}

async function deliverBatch(
  core: Core,
  domain: string,
  entry: ReadyDomain,
  active: readonly BatchItem[],
  firstReplies: readonly RegisterReply[],
): Promise<void> {
  const pendingPositions = pendingPositionsOf(firstReplies)
  if (pendingPositions.length === 0) {
    resolveFirstReplies(active, firstReplies)
    return
  }
  const resume = await core.readers.pauseForMigration(domain)
  try {
    if (core.lifecycle.closing) {
      resolveClosingItems(active, firstReplies, pendingPositions)
      return
    }
    await sendPendingBatch(core, entry, active, firstReplies, pendingPositions)
  } finally {
    resume()
  }
}

function rejectItems(items: readonly BatchItem[], reason: RegisterRejectReason): void {
  for (const item of items) item.resolve({ kind: 'rejected', reason })
}

function withdrawItems(items: readonly BatchItem[]): void {
  for (const item of items) item.resolve({ kind: 'unknown', diagnostic: 'withdrawn_before_start' })
}

async function sendPreparedBatch(
  core: Core,
  domain: string,
  entry: ReadyDomain,
  active: readonly BatchItem[],
): Promise<void> {
  const first = await sendBatch(
    core,
    entry,
    active.map(item => item.spec),
    false,
    () => {
      for (const item of active) item.expire('reply_wait_expired')
    },
  )
  await deliverBatch(core, domain, entry, active, first.replies)
}

async function settleBatchGrant(
  core: Core,
  items: readonly BatchItem[],
  pendingGrant: Acquired | Promise<Acquired>,
): Promise<Granted | null> {
  const grant = await pendingGrant
  if (grant.kind === 'closing') {
    rejectItems(items, 'closing')
    return null
  }
  if (grant.kind !== 'granted') {
    rejectItems(items, 'queue_full')
    return null
  }
  if (core.lifecycle.closing) {
    grant.release()
    withdrawItems(items)
    return null
  }
  return grant
}

async function flushBatch(
  core: Core,
  queues: Map<string, BatchQueue>,
  domain: string,
): Promise<void> {
  const queue = queues.get(domain)
  if (queue === undefined) return
  queues.delete(domain)
  const { grant: pendingGrant, items } = queue
  const grant = await settleBatchGrant(core, items, pendingGrant)
  if (grant === null) return
  try {
    const prepared = await prepareBatch(core, domain, items)
    if (prepared !== null) await sendPreparedBatch(core, domain, prepared.entry, prepared.active)
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error))
    for (const item of items) item.resolve({ kind: 'error', error: failure })
  } finally {
    grant.release()
  }
}

function enqueueItem(
  core: Core,
  queues: Map<string, BatchQueue>,
  domain: string,
  item: BatchItem,
): void {
  let queue = queues.get(domain)
  if (queue === undefined) {
    queue = { grant: core.admission.reserveControl(domain), items: [], scheduled: false }
    queues.set(domain, queue)
  }
  queue.items.push(item)
  if (queue.scheduled) return
  queue.scheduled = true
  queueMicrotask(() => {
    void flushBatch(core, queues, domain)
  })
}

export function createRegister(core: Core): SqlStorage['registerCombination'] {
  const queues = new Map<string, BatchQueue>()
  return async (input: CombinationRegistrationV2): Promise<RegisterResultV2> => {
    const rejection = (reason: RegisterRejectReason, said?: string): RegisterResultV2 => ({
      kind: 'rejected_before_accept',
      reason,
      diagnostic: core.diagnostic(said ?? refusedText(reason)),
    })
    const judged = judge(core, input)
    if (judged.kind === 'rejected') return rejection(judged.reason)
    const { spec, transactionDomain } = judged
    const registered = (scope: StorageScope): RegisterResultV2 => ({
      kind: 'registered',
      registration: {
        scope,
        transactionDomain,
        combinationVersion: spec.combinationVersion,
        manifestDigest: spec.manifestDigest,
        participants: spec.participants,
      },
    })
    const unknown = (text: string): RegisterResultV2 => ({
      kind: 'unknown',
      key: { scope: spec.scope, transactionDomain, combinationVersion: spec.combinationVersion },
      diagnostic: core.diagnostic(text),
    })
    const onDisk = async (scope: StorageScope): Promise<RegisterResultV2> => {
      if (scope.kind === 'system') return registered(scope)
      const synced = await core.durability.sync(scope.tenant)
      return synced.kind === 'synced' ? registered(scope) : unknown('sync_failed')
    }
    let expire: (diagnostic: string) => void = () => undefined
    const expired = new Promise<RegisterResultV2>(resolve => {
      expire = diagnostic => resolve(unknown(diagnostic))
    })
    const unhold = core.domains.hold(transactionDomain)
    const leave = core.inFlight.add({
      domain: transactionDomain,
      identity: null,
      expire: () => expire('close_deadline'),
    })
    const work = async (): Promise<RegisterResultV2> => {
      try {
        const outcome = await new Promise<BatchOutcome>(resolve => {
          enqueueItem(core, queues, transactionDomain, { spec, unhold, resolve, expire })
        })
        switch (outcome.kind) {
          case 'rejected':
            return rejection(outcome.reason, outcome.diagnostic)
          case 'unknown':
            return unknown(outcome.diagnostic)
          case 'error':
            return unknown(
              outcome.error instanceof WorkerExited ? 'worker_exited' : 'provider_error',
            )
          case 'reply':
            break
        }
        const reply = outcome.reply
        switch (reply.kind) {
          case 'registered':
            return await onDisk(spec.scope)
          case 'migration_pending':
            return unknown('provider_error')
          case 'conflict':
            return rejection('registration_conflict')
          case 'unavailable':
            return rejection('domain_unavailable')
          case 'withdrawn':
            return unknown('withdrawn_before_start')
          default:
            return unknown(reply.diagnostic)
        }
      } catch {
        return unknown('provider_error')
      } finally {
        unhold()
        leave()
      }
    }
    return Promise.race([work(), expired])
  }
}
