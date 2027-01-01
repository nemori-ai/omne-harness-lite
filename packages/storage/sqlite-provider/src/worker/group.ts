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

type Lost = Readonly<{ diagnostic: string; fatal: boolean }>
type Staged = Readonly<{ entry: Entry; receipt: ReceiptV2; writers: readonly string[] }>
type Ran = Readonly<{ staged: readonly Staged[]; stop: Stop | null }>

class Answers {
  readonly #sent = new Set<CommitJob>()
  readonly #jobs: readonly CommitJob[]
  readonly #post: Post

  constructor(jobs: readonly CommitJob[], post: Post) {
    this.#jobs = jobs
    this.#post = post
  }

  readonly send = (job: CommitJob, reply: CommitReply): void => {
    this.#sent.add(job)
    this.#post(job.id, reply)
  }

  settle(entry: Entry, make: (job: CommitJob) => CommitReply): void {
    for (const job of [entry.job, ...entry.waiters]) this.send(job, make(job))
  }

  receipt(entry: Entry, receipt: ReceiptV2, writers?: readonly string[]): void {
    this.settle(entry, job =>
      job.request.inputDigest === entry.job.request.inputDigest
        ? {
            kind: 'receipt',
            receipt,
            recalled: job !== entry.job,
            ...(writers !== undefined && job === entry.job ? { writers } : {}),
          }
        : { kind: 'conflict', existing: receipt },
    )
  }

  unknown(entry: Entry, diagnostic: string): void {
    this.settle(entry, () => ({ kind: 'unknown', diagnostic }))
  }

  unknownAll(staged: readonly Staged[], diagnostic: string): void {
    for (const item of staged) this.unknown(item.entry, diagnostic)
  }

  result(fatal: boolean): GroupResult {
    return { unstarted: this.#jobs.filter(job => !this.#sent.has(job)), fatal }
  }
}

function commitStaged(
  db: DatabaseSync,
  staged: readonly Staged[],
  answers: Answers,
): string | null {
  try {
    db.exec('COMMIT')
  } catch (error) {
    rollbackQuietly(db)
    const diagnostic = describeError('commit', error)
    answers.unknownAll(staged, diagnostic)
    return diagnostic
  }
  for (const item of staged) answers.receipt(item.entry, item.receipt, item.writers)
  return null
}

function endOuter(db: DatabaseSync, staged: readonly Staged[], answers: Answers): Lost | null {
  if (staged.length > 0) {
    const diagnostic = commitStaged(db, staged, answers)
    return diagnostic === null ? null : { diagnostic, fatal: db.isTransaction }
  }
  try {
    db.exec('ROLLBACK')
  } catch {
    rollbackQuietly(db)
  }
  return db.isTransaction ? { diagnostic: 'rollback_state_unclear', fatal: true } : null
}

function writeRollback(
  db: DatabaseSync,
  failed: Extract<Stop, { kind: 'failed' }>,
  answers: Answers,
): boolean {
  const { job } = failed.entry
  const receipt = receiptOf(
    'rolled_back',
    job.request.request,
    job.request.inputDigest,
    failed.outcome.entries,
  )
  if (!keepsReceipt(job)) {
    answers.receipt(failed.entry, receipt)
    return db.isTransaction
  }
  try {
    transact(db, () => insertReceipt(db, receipt))
    answers.receipt(failed.entry, receipt)
  } catch (error) {
    answers.unknown(failed.entry, describeError('rollback_receipt', error))
  }
  return db.isTransaction
}

function concludedStop(
  db: DatabaseSync,
  staged: readonly Staged[],
  stop: Exclude<Stop, { kind: 'broken' }>,
  answers: Answers,
): boolean {
  const cleared = clearSavepoint(db, stop.savepoint)
  if (cleared === 'unclear') {
    answers.unknownAll(staged, 'rollback_state_unclear')
    answers.unknown(stop.entry, 'rollback_state_unclear')
    return true
  }
  if (cleared === 'ended') {
    answers.unknownAll(staged, 'transaction_ended')
    if (stop.kind === 'failed' && staged.length === 0) return writeRollback(db, stop, answers)
    answers.unknown(stop.entry, 'transaction_ended')
    return false
  }
  const lost = endOuter(db, staged, answers)
  if (lost !== null) {
    answers.unknown(stop.entry, lost.diagnostic)
    return lost.fatal
  }
  if (stop.kind === 'failed') return writeRollback(db, stop, answers)
  answers.unknown(stop.entry, describeError('environment', stop.error))
  return false
}

function concluded(db: DatabaseSync, { staged, stop }: Ran, answers: Answers): boolean {
  if (stop === null) {
    commitStaged(db, staged, answers)
    return db.isTransaction
  }
  if (stop.kind !== 'broken') return concludedStop(db, staged, stop, answers)
  rollbackQuietly(db)
  answers.unknownAll(staged, 'group_aborted')
  answers.unknown(stop.entry, describeError('execute', stop.error))
  return db.isTransaction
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

  private begin(db: DatabaseSync): Lost | null {
    try {
      db.exec('BEGIN IMMEDIATE')
    } catch (error) {
      return { diagnostic: describeError('begin', error), fatal: false }
    }
    let generation: number | null = null
    try {
      generation = readWriteGeneration(db)
    } catch {}
    if (generation !== null && generation === this.state.writeGeneration) return null
    rollbackQuietly(db)
    return {
      diagnostic: generation === null ? 'write_generation_unreadable' : 'write_generation_changed',
      fatal: true,
    }
  }

  private openSet(db: DatabaseSync): WriteSet | Lost {
    if (this.set !== null) return this.set
    const refused = this.begin(db)
    if (refused !== null) return refused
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
    const settleReceipt = (
      entry: Entry,
      receipt: ReceiptV2,
      done?: Pick<Extract<Outcome, { kind: 'participated' }>, 'wrote' | 'writers'>,
    ): void =>
      settle(entry, job =>
        job.request.inputDigest === entry.job.request.inputDigest
          ? {
              kind: 'receipt',
              receipt,
              recalled: job !== entry.job,
              ...(done !== undefined && job === entry.job
                ? { staged: true as const, wrote: done.wrote, writers: done.writers }
                : {}),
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
      if (index > 0 && this.sliceOver(started)) break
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
          settleReceipt(entry, receipt, outcome)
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
    const answers = new Answers(jobs, post)
    const entries = this.admit(db, jobs, answers.send)
    if (entries.length === 0) return answers.result(false)
    const unloaded = await this.loadModules(entries)
    if (unloaded !== null) {
      for (const entry of entries) answers.settle(entry, () => unloaded)
      return answers.result(false)
    }
    const refused = this.begin(db)
    if (refused !== null) {
      for (const entry of entries) answers.unknown(entry, refused.diagnostic)
      return answers.result(refused.fatal)
    }
    return answers.result(concluded(db, this.execute(db, entries), answers))
  }

  private sliceOver(started: number): boolean {
    return (
      this.closing() ||
      /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now() -
        started >
        this.env.groupMaxExecutionSliceMs
    )
  }

  private execute(db: DatabaseSync, entries: readonly Entry[]): Ran {
    const staged: Staged[] = []
    const started =
      /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now()
    for (const [index, entry] of entries.entries()) {
      if (index > 0 && this.sliceOver(started)) break
      const stop = this.runOne(db, entry, `op_${String(index + 1)}`, staged)
      if (stop !== null) return { staged, stop }
    }
    return { staged, stop: null }
  }

  private runOne(db: DatabaseSync, entry: Entry, savepoint: string, staged: Staged[]): Stop | null {
    const request = entry.job.request.request
    let outcome: Outcome
    try {
      db.exec(`SAVEPOINT ${savepoint}`)
      outcome = runParticipants(db, this.env, entry.order, this.descriptors, entry.modules, request)
    } catch (error) {
      return { kind: 'broken', entry, error }
    }
    if (outcome.kind === 'stopped') return { kind: 'failed', entry, savepoint, outcome }
    if (outcome.kind !== 'participated')
      return { kind: 'environment', entry, savepoint, error: outcome.error }
    const receipt = receiptOf('committed', request, entry.job.request.inputDigest, outcome.entries)
    try {
      recordCommitted(db, request, receipt, keepsReceipt(entry.job))
      db.exec(`RELEASE ${savepoint}`)
    } catch (error) {
      return { kind: 'environment', entry, savepoint, error }
    }
    staged.push({ entry, receipt, writers: outcome.writers })
    return null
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
