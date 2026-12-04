import type { DatabaseSync } from 'node:sqlite'
import { isOwnerDomain } from '@omne-harness/sql-contract'
import type { ParticipantDescriptor, ReceiptV2 } from '@omne-harness/sql-contract'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import { canonicalJson, utf8Length } from '../json.ts'
import { readWriteGeneration, rollbackQuietly, transact, type WorkerState } from './domain.ts'
import { describeError, loadFailure } from './errors.ts'
import {
  checkRegistration,
  executionOrder,
  insertReceipt,
  readReceipt,
  receiptOf,
  recordCommitted,
  runParticipants,
  type Outcome,
} from './execute.ts'
import { MaterialMismatch } from './modules.ts'
import type { CommitReply, SettledSet, WorkerEnv, WorkerRequest } from './protocol.ts'
import { findSingletons } from './schema.ts'

export type Queued = { id: number; request: WorkerRequest; arrivedAt: number }
export type CommitJob = Queued & { request: Extract<WorkerRequest, { kind: 'commit' }> }

export const isCommitJob = (item: Queued): item is CommitJob => item.request.kind === 'commit'

type Post = (id: number, reply: CommitReply) => void
export type GroupResult = Readonly<{
  unstarted: CommitJob[]
  /** The connection state is unclear: the Worker must end after the replies. */
  fatal: boolean
  lost?: string
}>

export type SettleOutcome =
  | Readonly<{ kind: 'empty' }>
  | Readonly<{ kind: 'settled'; set: SettledSet }>
  | Readonly<{ kind: 'lost'; diagnostic: string }>

/** The outer transaction that stays open between groups: what ran in it was answered and is not committed. */
type WriteSet = {
  operations: number
  writes: number
  readonly participants: Set<string>
  since: number
}

const WRITE_SET_SAVEPOINT = 'ws_op'

type Entry = {
  readonly job: CommitJob
  readonly waiters: CommitJob[]
  readonly order: string[]
  readonly modules: Map<string, ParticipantModule>
}

type Stop =
  | Readonly<{ kind: 'failed'; entry: Entry; savepoint: string; outcome: StoppedOutcome }>
  | Readonly<{ kind: 'environment'; entry: Entry; savepoint: string; error: unknown }>
  | Readonly<{ kind: 'broken'; entry: Entry; error: unknown }>

type StoppedOutcome = Extract<Outcome, { kind: 'stopped' }>

const jobBytes = (job: CommitJob): number => utf8Length(canonicalJson(job.request.request))

const keepsReceipt = (job: CommitJob): boolean => job.request.request.identity.recall !== 'never'

function clearSavepoint(db: DatabaseSync, savepoint: string): 'cleared' | 'ended' | 'unclear' {
  if (!db.isTransaction) return 'ended'
  try {
    db.exec(`ROLLBACK TO ${savepoint}`)
    db.exec(`RELEASE ${savepoint}`)
    return 'cleared'
  } catch {
    return 'unclear'
  }
}

export class GroupRunner {
  private readonly env: WorkerEnv
  private readonly state: WorkerState
  private readonly descriptors: ReadonlyMap<string, ParticipantDescriptor>
  private singletons: ReadonlySet<string> | null = null
  private readonly closing: () => boolean
  private set: WriteSet | null = null

  constructor(env: WorkerEnv, state: WorkerState, closing: () => boolean = () => false) {
    this.closing = closing
    this.env = env
    this.state = state
    this.descriptors = new Map(env.catalog.participants.map(item => [item.participant, item]))
  }

  invalidate(): void {
    this.singletons = null
  }

  lingers(): boolean {
    return this.env.writeSetLingerMs > 0 && isOwnerDomain(this.env.domain)
  }

  get openSince(): number | null {
    return this.set?.since ?? null
  }

  get openOperations(): number {
    return this.set?.operations ?? 0
  }

  abandon(): void {
    this.set = null
    if (this.state.db !== null) rollbackQuietly(this.state.db)
  }

  /** Commits the open write set. A commit that fails loses the set: its operations were answered. */
  settle(): SettleOutcome {
    const db = this.state.db
    const set = this.set
    if (set === null || db === null) return { kind: 'empty' }
    this.set = null
    if (!db.isTransaction) return { kind: 'lost', diagnostic: 'transaction_ended' }
    try {
      db.exec('COMMIT')
    } catch (error) {
      rollbackQuietly(db)
      return { kind: 'lost', diagnostic: describeError('commit', error) }
    }
    return {
      kind: 'settled',
      set: { operations: set.operations, participants: [...set.participants].sort() },
    }
  }

  private groupable(job: CommitJob): boolean {
    const db = this.state.db
    if (db === null || (job.request.request.releases?.length ?? 0) > 0) return false
    this.singletons ??= new Set(findSingletons(db, this.env.catalog.participants))
    const singletons = this.singletons
    return job.request.request.commands.every(command => {
      const descriptor = this.descriptors.get(command.participant)
      return (
        descriptor !== undefined &&
        descriptor.grouping === 'groupable' &&
        !singletons.has(command.participant)
      )
    })
  }

  async collect(
    first: CommitJob,
    inbox: Queued[],
    wait: (ms: number) => Promise<void>,
  ): Promise<CommitJob[]> {
    const group = [first]
    if (!this.groupable(first)) return group
    const lingering = this.lingers()
    const { groupMaxOperations, groupMaxInputBytes, groupMaxResponseReservationBytes } = this.env
    let bytes = jobBytes(first)
    const deadline = first.arrivedAt + this.env.groupCollectMs
    while (group.length < groupMaxOperations) {
      const next = inbox[0]
      if (next === undefined) {
        if (lingering) break
        const left =
          deadline -
          /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now()
        if (left <= 0) break
        await wait(left)
        continue
      }
      if (!isCommitJob(next) || !this.groupable(next)) break
      const size = jobBytes(next)
      if (
        bytes + size > groupMaxInputBytes ||
        (group.length + 1) * this.env.maxOperationResponseBytes > groupMaxResponseReservationBytes
      )
        break
      bytes += size
      group.push(next)
      inbox.shift()
    }
    return group
  }

  run(jobs: readonly CommitJob[], post: Post): Promise<GroupResult> {
    return this.lingers() ? this.runStaged(jobs, post) : this.runCommitted(jobs, post)
  }

  private async loadModules(entries: readonly Entry[]): Promise<CommitReply | null> {
    try {
      for (const entry of entries)
        for (const name of entry.order) {
          const descriptor = this.descriptors.get(name) as ParticipantDescriptor
          entry.modules.set(
            name,
            await this.state.modules.load<ParticipantModule>(
              descriptor.moduleUrl,
              descriptor.codeDigest,
            ),
          )
        }
      return null
    } catch (error) {
      return loadFailure(error) === 'transient'
        ? { kind: 'rejected', reason: 'domain_unavailable' }
        : {
            kind: 'quarantine',
            diagnostic:
              error instanceof MaterialMismatch ? 'material_digest_mismatch' : 'module_load_failed',
          }
    }
  }

  private openSet(db: DatabaseSync): WriteSet | Readonly<{ diagnostic: string; fatal: boolean }> {
    if (this.set !== null) return this.set
    try {
      db.exec('BEGIN IMMEDIATE')
    } catch (error) {
      return { diagnostic: describeError('begin', error), fatal: false }
    }
    let generation: number | null = null
    try {
      generation = readWriteGeneration(db)
    } catch {}
    if (generation === null || generation !== this.state.writeGeneration) {
      rollbackQuietly(db)
      return {
        diagnostic:
          generation === null ? 'write_generation_unreadable' : 'write_generation_changed',
        fatal: true,
      }
    }
    this.set = {
      operations: 0,
      writes: 0,
      participants: new Set(),
      since:
        /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now(),
    }
    return this.set
  }

  /** Runs the jobs in the write set and answers each as it ends: nothing is committed until `settle`. */
  private async runStaged(jobs: readonly CommitJob[], post: Post): Promise<GroupResult> {
    const db = this.state.db as DatabaseSync
    const sent = new Set<CommitJob>()
    const send = (job: CommitJob, reply: CommitReply): void => {
      sent.add(job)
      post(job.id, reply)
    }
    const settle = (entry: Entry, make: (job: CommitJob) => CommitReply): void => {
      for (const job of [entry.job, ...entry.waiters]) send(job, make(job))
    }
    const settleReceipt = (entry: Entry, receipt: ReceiptV2, wrote?: readonly string[]): void =>
      settle(entry, job =>
        job.request.inputDigest === entry.job.request.inputDigest
          ? {
              kind: 'receipt',
              receipt,
              recalled: job !== entry.job,
              ...(wrote !== undefined && job === entry.job ? { staged: true as const, wrote } : {}),
            }
          : { kind: 'conflict', existing: receipt },
      )
    const settleUnknown = (entry: Entry, diagnostic: string): void =>
      settle(entry, () => ({ kind: 'unknown', diagnostic }))
    const rest = (): CommitJob[] => jobs.filter(job => !sent.has(job))

    const entries = this.admit(db, jobs, send)
    if (entries.length === 0) return { unstarted: rest(), fatal: false }
    const unloaded = await this.loadModules(entries)
    if (unloaded !== null) {
      for (const entry of entries) settle(entry, () => unloaded)
      return { unstarted: rest(), fatal: false }
    }
    const opened = this.openSet(db)
    if ('diagnostic' in opened) {
      for (const entry of entries) settleUnknown(entry, opened.diagnostic)
      return { unstarted: rest(), fatal: opened.fatal }
    }
    const set = opened
    const abandon = (diagnostic: string, fatal: boolean): GroupResult => {
      const answered = set.operations > 0
      this.set = null
      rollbackQuietly(db)
      return {
        unstarted: rest(),
        fatal: fatal || db.isTransaction,
        ...(answered ? { lost: diagnostic } : {}),
      }
    }
    const started =
      /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now()
    for (const [index, entry] of entries.entries()) {
      if (
        index > 0 &&
        (this.closing() ||
          /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now() -
            started >
            this.env.groupMaxExecutionSliceMs)
      )
        break
      const request = entry.job.request.request
      let outcome: Outcome
      try {
        db.exec(`SAVEPOINT ${WRITE_SET_SAVEPOINT}`)
        outcome = runParticipants(
          db,
          this.env,
          entry.order,
          this.descriptors,
          entry.modules,
          request,
        )
      } catch (error) {
        settleUnknown(entry, describeError('execute', error))
        return abandon('write_set_aborted', false)
      }
      let trouble: unknown = outcome.kind === 'environment' ? outcome.error : null
      if (outcome.kind === 'participated') {
        const receipt = receiptOf(
          'committed',
          request,
          entry.job.request.inputDigest,
          outcome.entries,
        )
        try {
          recordCommitted(db, request, receipt, keepsReceipt(entry.job))
          db.exec(`RELEASE ${WRITE_SET_SAVEPOINT}`)
          set.operations += 1
          set.writes += 1
          for (const command of request.commands) set.participants.add(command.participant)
          settleReceipt(entry, receipt, outcome.wrote)
          continue
        } catch (error) {
          trouble = error
        }
      }
      const cleared = clearSavepoint(db, WRITE_SET_SAVEPOINT)
      if (cleared !== 'cleared') {
        const diagnostic = cleared === 'ended' ? 'transaction_ended' : 'rollback_state_unclear'
        settleUnknown(entry, diagnostic)
        return abandon(diagnostic, cleared === 'unclear')
      }
      if (outcome.kind !== 'stopped') {
        settleUnknown(entry, describeError('environment', trouble))
        break
      }
      const receipt = receiptOf(
        'rolled_back',
        request,
        entry.job.request.inputDigest,
        outcome.entries,
      )
      if (keepsReceipt(entry.job)) {
        try {
          insertReceipt(db, receipt)
          set.writes += 1
        } catch (error) {
          settleUnknown(entry, describeError('rollback_receipt', error))
          return abandon('write_set_aborted', false)
        }
      }
      settleReceipt(entry, receipt)
      break
    }
    if (set.writes === 0) {
      this.set = null
      rollbackQuietly(db)
      return { unstarted: rest(), fatal: db.isTransaction }
    }
    return { unstarted: rest(), fatal: false }
  }

  private async runCommitted(jobs: readonly CommitJob[], post: Post): Promise<GroupResult> {
    const db = this.state.db as DatabaseSync
    const sent = new Set<CommitJob>()
    const send = (job: CommitJob, reply: CommitReply): void => {
      sent.add(job)
      post(job.id, reply)
    }
    const settle = (entry: Entry, make: (job: CommitJob) => CommitReply): void => {
      for (const job of [entry.job, ...entry.waiters]) send(job, make(job))
    }
    const settleReceipt = (entry: Entry, receipt: ReceiptV2): void =>
      settle(entry, job =>
        job.request.inputDigest === entry.job.request.inputDigest
          ? { kind: 'receipt', receipt, recalled: job !== entry.job }
          : { kind: 'conflict', existing: receipt },
      )
    const settleUnknown = (entry: Entry, diagnostic: string): void =>
      settle(entry, () => ({ kind: 'unknown', diagnostic }))
    const rest = (): CommitJob[] => jobs.filter(job => !sent.has(job))

    const entries = this.admit(db, jobs, send)
    if (entries.length === 0) return { unstarted: rest(), fatal: false }
    try {
      for (const entry of entries)
        for (const name of entry.order) {
          const descriptor = this.descriptors.get(name) as ParticipantDescriptor
          entry.modules.set(
            name,
            await this.state.modules.load<ParticipantModule>(
              descriptor.moduleUrl,
              descriptor.codeDigest,
            ),
          )
        }
    } catch (error) {
      const reply: CommitReply =
        loadFailure(error) === 'transient'
          ? { kind: 'rejected', reason: 'domain_unavailable' }
          : {
              kind: 'quarantine',
              diagnostic:
                error instanceof MaterialMismatch
                  ? 'material_digest_mismatch'
                  : 'module_load_failed',
            }
      for (const entry of entries) settle(entry, () => reply)
      return { unstarted: rest(), fatal: false }
    }

    try {
      db.exec('BEGIN IMMEDIATE')
    } catch (error) {
      for (const entry of entries) settleUnknown(entry, describeError('begin', error))
      return { unstarted: rest(), fatal: false }
    }
    let generation: number | null = null
    try {
      generation = readWriteGeneration(db)
    } catch {}
    if (generation === null || generation !== this.state.writeGeneration) {
      rollbackQuietly(db)
      const diagnostic =
        generation === null ? 'write_generation_unreadable' : 'write_generation_changed'
      for (const entry of entries) settleUnknown(entry, diagnostic)
      return { unstarted: rest(), fatal: true }
    }

    const staged: { entry: Entry; receipt: ReceiptV2 }[] = []
    const started =
      /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now()
    let stop: Stop | null = null
    for (const [index, entry] of entries.entries()) {
      if (
        index > 0 &&
        (this.closing() ||
          /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now() -
            started >
            this.env.groupMaxExecutionSliceMs)
      )
        break
      const savepoint = `op_${String(index + 1)}`
      const request = entry.job.request.request
      let outcome: Outcome
      try {
        db.exec(`SAVEPOINT ${savepoint}`)
        outcome = runParticipants(
          db,
          this.env,
          entry.order,
          this.descriptors,
          entry.modules,
          request,
        )
      } catch (error) {
        stop = { kind: 'broken', entry, error }
        break
      }
      if (outcome.kind === 'participated') {
        const receipt = receiptOf(
          'committed',
          request,
          entry.job.request.inputDigest,
          outcome.entries,
        )
        try {
          recordCommitted(db, request, receipt, keepsReceipt(entry.job))
          db.exec(`RELEASE ${savepoint}`)
        } catch (error) {
          stop = { kind: 'environment', entry, savepoint, error }
          break
        }
        staged.push({ entry, receipt })
        continue
      }
      stop =
        outcome.kind === 'stopped'
          ? { kind: 'failed', entry, savepoint, outcome }
          : { kind: 'environment', entry, savepoint, error: outcome.error }
      break
    }

    const commitOuter = (): unknown => {
      try {
        db.exec('COMMIT')
        return null
      } catch (error) {
        rollbackQuietly(db)
        return error
      }
    }
    const unknownStaged = (diagnostic: string): void => {
      for (const item of staged) settleUnknown(item.entry, diagnostic)
    }
    const settleStaged = (): void => {
      for (const item of staged) settleReceipt(item.entry, item.receipt)
    }
    const writeRollback = (failed: Extract<Stop, { kind: 'failed' }>): boolean => {
      const request = failed.entry.job.request.request
      const receipt = receiptOf(
        'rolled_back',
        request,
        failed.entry.job.request.inputDigest,
        failed.outcome.entries,
      )
      if (!keepsReceipt(failed.entry.job)) {
        settleReceipt(failed.entry, receipt)
        return db.isTransaction
      }
      try {
        transact(db, () => insertReceipt(db, receipt))
        settleReceipt(failed.entry, receipt)
      } catch (error) {
        settleUnknown(failed.entry, describeError('rollback_receipt', error))
      }
      return db.isTransaction
    }

    if (stop === null) {
      const error = commitOuter()
      if (error === null) settleStaged()
      else unknownStaged(describeError('commit', error))
      return { unstarted: rest(), fatal: db.isTransaction }
    }
    if (stop.kind === 'broken') {
      rollbackQuietly(db)
      unknownStaged('group_aborted')
      settleUnknown(stop.entry, describeError('execute', stop.error))
      return { unstarted: rest(), fatal: db.isTransaction }
    }

    const cleared = clearSavepoint(db, stop.savepoint)
    if (cleared === 'unclear') {
      unknownStaged('rollback_state_unclear')
      settleUnknown(stop.entry, 'rollback_state_unclear')
      return { unstarted: rest(), fatal: true }
    }
    if (cleared === 'ended') {
      unknownStaged('transaction_ended')
      if (stop.kind === 'failed' && staged.length === 0) {
        const fatal = writeRollback(stop)
        return { unstarted: rest(), fatal }
      }
      settleUnknown(stop.entry, 'transaction_ended')
      return { unstarted: rest(), fatal: false }
    }

    if (staged.length > 0) {
      const error = commitOuter()
      if (error !== null) {
        const diagnostic = describeError('commit', error)
        unknownStaged(diagnostic)
        settleUnknown(stop.entry, diagnostic)
        return { unstarted: rest(), fatal: db.isTransaction }
      }
      settleStaged()
    } else {
      try {
        db.exec('ROLLBACK')
      } catch {
        rollbackQuietly(db)
      }
      if (db.isTransaction) {
        settleUnknown(stop.entry, 'rollback_state_unclear')
        return { unstarted: rest(), fatal: true }
      }
    }
    if (stop.kind === 'environment') {
      settleUnknown(stop.entry, describeError('environment', stop.error))
      return { unstarted: rest(), fatal: false }
    }
    const fatal = writeRollback(stop)
    return { unstarted: rest(), fatal }
  }

  private admit(
    db: DatabaseSync,
    jobs: readonly CommitJob[],
    send: (job: CommitJob, reply: CommitReply) => void,
  ): Entry[] {
    const entries: Entry[] = []
    const byIdentity = new Map<string, Entry>()
    for (const job of jobs) {
      const request = job.request.request
      const rejected = checkRegistration(db, this.env, request, this.descriptors)
      if (rejected !== null) {
        send(job, { kind: 'rejected', reason: rejected })
        continue
      }
      const existing = keepsReceipt(job) ? readReceipt(db, request.identity) : null
      if (existing !== null) {
        send(
          job,
          existing.inputDigest === job.request.inputDigest
            ? { kind: 'receipt', receipt: existing, recalled: true }
            : { kind: 'conflict', existing },
        )
        continue
      }
      const key = JSON.stringify([
        request.identity.operation,
        request.identity.operationKey,
        keepsReceipt(job),
      ])
      const owner = byIdentity.get(key)
      if (owner !== undefined) {
        owner.waiters.push(job)
        continue
      }
      const entry: Entry = {
        job,
        waiters: [],
        order: executionOrder(
          request.commands.map(command => command.participant),
          this.descriptors,
        ),
        modules: new Map(),
      }
      entries.push(entry)
      byIdentity.set(key, entry)
    }
    return entries
  }
}
