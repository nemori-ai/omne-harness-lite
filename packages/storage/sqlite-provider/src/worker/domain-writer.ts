import { openDomain, registerBatchInDomain, rollbackQuietly, type WorkerState } from './domain.ts'
import { runQuery } from './execute.ts'
import { GroupRunner, isCommitJob, type Queued } from './group.ts'
import type { ModuleCache } from './modules.ts'
import type {
  InternalErrorReply,
  SettleReply,
  SettledSet,
  WithdrawnReply,
  WorkerEnv,
  WorkerRequest,
  WriteSetNote,
  WriterMessage,
} from './protocol.ts'
import { runLoad, runRead } from './read-port.ts'
import { tallyOf, type StatementTally } from './statements.ts'
import { WalMaintainer } from './wal.ts'

const WITHDRAWABLE: ReadonlySet<WorkerRequest['kind']> = new Set([
  'register_batch',
  'commit',
  'query',
])

/** One request of the writer to itself: the write set has been open as long as it may. */
const OWN_SETTLE = 0
const WRITE_SET_MAX_OPERATIONS = 4096

function internalError(error: unknown): InternalErrorReply {
  return {
    kind: 'internal_error',
    diagnostic: error instanceof Error ? error.name : 'internal_error',
  }
}

/** The one write connection of a domain, and what waits for it. Several run on one thread; each ends alone. */
export class DomainWriter {
  readonly #env: WorkerEnv
  readonly #tell: (message: WriterMessage) => void
  readonly #ended: () => void
  readonly #state: WorkerState
  readonly #closingFlag: Int32Array
  readonly #runner: GroupRunner
  readonly #wal: WalMaintainer
  readonly #tally: StatementTally | null
  readonly #inbox: Queued[] = []
  readonly #settledSets: SettledSet[] = []
  readonly #upkeep: NodeJS.Timeout
  #notify: (() => void) | null = null
  #pumping = false
  #lostSet: string | null = null
  /** A write set was lost, or the connection cannot be trusted: the writer ends after it has said so. */
  #ending = false
  #gone = false
  #lingerTimer: NodeJS.Timeout | null = null

  constructor(
    env: WorkerEnv,
    modules: ModuleCache,
    tell: (message: WriterMessage) => void,
    ended: () => void,
  ) {
    this.#env = env
    this.#tell = tell
    this.#ended = ended
    this.#state = { db: null, modules, writeGeneration: null, scope: null }
    this.#closingFlag = new Int32Array(env.closingFlag)
    this.#runner = new GroupRunner(env, this.#state, () => this.#closing())
    this.#wal = new WalMaintainer(
      env,
      () => this.#state.db,
      state => tell({ event: 'wal', generation: env.generation, state }),
    )
    this.#tally = env.statementReadings ? tallyOf(env) : null
    this.#upkeep = setInterval(() => {
      if (!this.#pumping) this.#maintain()
    }, env.checkpointIntervalMs)
    this.#upkeep.unref()
  }

  receive(id: number, request: WorkerRequest): void {
    if (this.#gone) return
    this.#inbox.push({
      id,
      request,
      arrivedAt:
        /* wall-clock: operation-timing -- Group collection window and execution slice (SPEC 7.3). */ performance.now(),
    })
    this.#notify?.()
    void this.#pump()
  }

  #closing(): boolean {
    return Atomics.load(this.#closingFlag, 0) === 1
  }

  #writeSetNote(): WriteSetNote | undefined {
    if (!this.#runner.lingers()) return undefined
    const lost = this.#lostSet
    this.#lostSet = null
    return {
      open: this.#runner.openSince !== null,
      settled: this.#settledSets.splice(0),
      ...(lost === null ? {} : { lost }),
    }
  }

  #post(id: number, reply: unknown): void {
    const statements = this.#tally?.drain() ?? []
    const writeSet = this.#writeSetNote()
    this.#tell({
      id,
      generation: this.#env.generation,
      reply,
      ...(statements.length === 0 ? {} : { statements }),
      ...(writeSet === undefined ? {} : { writeSet }),
    })
  }

  #tellWriteSet(): void {
    const writeSet = this.#writeSetNote()
    if (writeSet === undefined) return
    this.#tell({ event: 'write-set', generation: this.#env.generation, writeSet })
  }

  /** Commits the open write set before anything that must not see it open. */
  #settleWriteSet(): SettleReply {
    if (this.#lingerTimer !== null) clearTimeout(this.#lingerTimer)
    this.#lingerTimer = null
    const outcome = this.#runner.settle()
    if (outcome.kind === 'settled' && outcome.set.operations > 0)
      this.#settledSets.push(outcome.set)
    if (outcome.kind !== 'lost') return { kind: 'settled' }
    this.#ending = true
    this.#lostSet = outcome.diagnostic
    return { kind: 'lost', diagnostic: outcome.diagnostic }
  }

  #armLinger(): void {
    const since = this.#runner.openSince
    if (since === null || this.#lingerTimer !== null) return
    const left =
      since +
      this.#env.writeSetLingerMs -
      /* wall-clock: operation-timing -- How long a write set has been open (SPEC write set). */ performance.now()
    this.#lingerTimer = setTimeout(
      () => {
        this.#lingerTimer = null
        this.receive(OWN_SETTLE, { kind: 'settle' })
      },
      Math.max(0, left),
    )
    this.#lingerTimer.unref()
  }

  #waitForArrival(ms: number): Promise<void> {
    return new Promise(resolve => {
      const done = (): void => {
        clearTimeout(timer)
        this.#notify = null
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.#notify = done
    })
  }

  /** Closing the connection rolls back what is open on it and frees the file, as the end of a thread does. */
  #end(): void {
    if (this.#gone) return
    this.#gone = true
    clearInterval(this.#upkeep)
    if (this.#lingerTimer !== null) clearTimeout(this.#lingerTimer)
    this.#inbox.length = 0
    this.#closeConnection()
    this.#ended()
  }

  #closeConnection(): void {
    try {
      this.#state.db?.close()
    } catch {}
    this.#state.db = null
  }

  /** A read of the domain on the write connection: it sees the open write set and leaves it open. */
  async #readThrough(
    id: number,
    request: Extract<WorkerRequest, { kind: 'read' }>,
  ): Promise<unknown> {
    const { db, modules } = this.#state
    const through = { db, modules, tally: this.#tally }
    await runLoad(through, request.handler)
    this.#tell({ event: 'read-began', generation: this.#env.generation, id })
    const { fatal, ...reply } = await runRead(through, request.handler, request.input)
    if (fatal !== true) return reply
    this.#ending = true
    if (this.#runner.openSince !== null) {
      this.#runner.abandon()
      this.#lostSet = 'write_set_aborted'
    }
    return reply
  }

  async #handle({ id, request }: Queued): Promise<unknown> {
    if (request.kind === 'read') return this.#readThrough(id, request)
    const settled = this.#settleWriteSet()
    switch (request.kind) {
      case 'settle':
        return settled
      case 'open': {
        const reply = await openDomain(this.#env, this.#state, request.create)
        this.#runner.invalidate()
        return reply
      }
      case 'register_batch': {
        const { reply, migrated } = await registerBatchInDomain(
          this.#env,
          this.#state,
          request.registrations,
          request.readersPaused,
        )
        if (migrated) this.#runner.invalidate()
        return reply
      }
      case 'query':
        return runQuery(this.#state, request.identity)
      case 'close':
        this.#closeConnection()
        return { kind: 'closed' }
      case 'commit':
        throw new Error('a commit runs in a group')
    }
  }

  async #runGroup(first: Queued): Promise<void> {
    if (!isCommitJob(first)) return
    const runner = this.#runner
    const jobs = await runner.collect(first, this.#inbox, ms => this.#waitForArrival(ms))
    const posted = new Set<number>()
    if (this.#closing()) {
      for (const job of jobs) this.#post(job.id, { kind: 'withdrawn' } satisfies WithdrawnReply)
      return
    }
    try {
      const result = await runner.run(jobs, (id, reply) => {
        posted.add(id)
        this.#post(id, reply)
      })
      this.#inbox.unshift(...result.unstarted)
      if (result.lost !== undefined) {
        this.#lostSet = result.lost
        this.#tellWriteSet()
      }
      if (result.fatal) return this.#end()
      if (runner.openOperations >= WRITE_SET_MAX_OPERATIONS) {
        this.#settleWriteSet()
        this.#tellWriteSet()
        if (this.#ending) return this.#end()
      }
      this.#armLinger()
    } catch (error) {
      const answered = runner.openOperations > 0
      runner.abandon()
      if (this.#state.db !== null) rollbackQuietly(this.#state.db)
      for (const job of jobs) if (!posted.has(job.id)) this.#post(job.id, internalError(error))
      if (!answered) return
      this.#lostSet = 'write_set_aborted'
      this.#tellWriteSet()
      this.#end()
    }
  }

  async #dispatch(item: Queued): Promise<void> {
    if (item.request.kind !== 'read') this.#wal.noteCommit()
    if (isCommitJob(item)) return this.#runGroup(item)
    let reply: unknown
    try {
      reply =
        this.#closing() && WITHDRAWABLE.has(item.request.kind)
          ? ({ kind: 'withdrawn' } satisfies WithdrawnReply)
          : await this.#handle(item)
    } catch (error) {
      reply = internalError(error)
    }
    if (item.id === OWN_SETTLE) this.#tellWriteSet()
    else this.#post(item.id, reply)
    if (item.request.kind === 'close' || this.#ending) this.#end()
  }

  async #pump(): Promise<void> {
    if (this.#pumping) return
    this.#pumping = true
    try {
      for (let item = this.#inbox.shift(); item !== undefined; item = this.#inbox.shift()) {
        await this.#dispatch(item)
        this.#maintain()
      }
    } finally {
      this.#pumping = false
    }
  }

  #maintain(): void {
    if (this.#gone || this.#closing()) return
    try {
      this.#wal.tick()
    } catch {}
  }
}
