import type {
  JsonValue,
  ReadHandlerDescriptor,
  ReadUnavailableReason,
  StorageReaderCount,
  StorageScope,
} from '@omne-harness/sql-contract'
import type { SqliteStorageConfig } from './config.ts'
import type { Domains, Lifecycle, VerifiedDomain } from './domains.ts'
import { decodeScope, refusedText, scopeKey } from './fields.ts'
import { ReaderClient } from './reader-client.ts'
import type { WriteBarrier } from './write-barrier.ts'
import type { HandlerSpec, ReaderReply } from './worker/reader-protocol.ts'
import { Places } from './places.ts'
import { WaitingQueue, type Acquired, type Fit, type Flow } from './waiting.ts'
import { WorkerExited, WriterClient } from './writer-client.ts'

export type ReadOutcome =
  | Readonly<{ kind: 'read'; output: JsonValue; bytes: number }>
  | Readonly<{ kind: 'cancelled' }>
  | Readonly<{
      kind: 'unavailable'
      reason: Exclude<ReadUnavailableReason, 'invalid'>
      diagnostic: string
    }>

type Reserved = Flow & Readonly<{ bytes: number }>

export type ReadJob = Readonly<{
  domain: string
  share: string
  scope: StorageScope
  handler: ReadHandlerDescriptor
  input: JsonValue
  signal: AbortSignal | undefined
}>

export type LiveReader = Readonly<{
  domain: string
  scope: StorageScope
  workerGeneration: number
  leaseName: string
  busy: boolean
}>

const unavailable = (
  reason: Exclude<ReadUnavailableReason, 'invalid'>,
  diagnostic: string = refusedText(reason),
): ReadOutcome => ({ kind: 'unavailable', reason, diagnostic })

const READ_REFUSAL = {
  full: unavailable('queue_full'),
  expired: unavailable('queue_timeout'),
  aborted: { kind: 'cancelled' },
  closing: unavailable('closing'),
} as const satisfies Record<Exclude<Acquired['kind'], 'granted'>, ReadOutcome>

const specOf = (handler: ReadHandlerDescriptor): HandlerSpec => ({
  handler: handler.handler,
  moduleUrl: handler.moduleUrl,
  codeDigest: handler.codeDigest,
  readTables: handler.readTables,
  requiresMigrations: handler.requiresMigrations,
  maxOutputBytes: handler.maxOutputBytes,
  maxRowsRead: handler.maxRowsRead,
})

type Phase = 'queued' | 'assigned' | 'dispatched'

class Task {
  readonly job: ReadJob
  phase: Phase = 'queued'
  settled = false
  leaveQueue: (() => void) | null = null
  readonly withdraw = new AbortController()
  private timer: NodeJS.Timeout | null = null
  private finished = false
  private readonly onSettled: (outcome: ReadOutcome) => void
  private readonly giveBack: () => void
  private readonly signal: AbortSignal | undefined
  private readonly onAbort: () => void

  constructor(
    job: ReadJob,
    onSettled: (outcome: ReadOutcome) => void,
    giveBack: () => void,
    onAbort: () => void,
  ) {
    this.job = job
    this.onSettled = onSettled
    this.giveBack = giveBack
    this.signal = job.signal
    this.onAbort = onAbort
    this.signal?.addEventListener('abort', onAbort, { once: true })
  }

  settle(outcome: ReadOutcome): void {
    if (this.settled) return
    this.settled = true
    this.stopTimer()
    this.signal?.removeEventListener('abort', this.onAbort)
    this.withdraw.abort()
    this.onSettled(outcome)
  }

  finish(): void {
    if (this.finished) return
    this.finished = true
    this.stopTimer()
    this.giveBack()
  }

  startTimer(ms: number, fire: () => void): void {
    this.stopTimer()
    this.timer = setTimeout(fire, ms)
  }

  stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}

type PoolReader = {
  client: ReaderClient
  readonly domain: string
  readonly entry: VerifiedDomain
  readonly generation: number
  readonly leaseName: string
  readonly lease: object
  schema: number
  boundScope: string | null
  state: 'starting' | 'idle' | 'busy' | 'reconnect' | 'closing'
  idleTimer: NodeJS.Timeout | null
  readonly loaded: Set<string>
  readonly waiters: (() => void)[]
}

type ReaderAcquisition = PoolReader | WriterClient | 'start-failed' | null

type DomainReaders = {
  readonly queue: Task[]
  readonly readers: PoolReader[]
  schema: number
  pauses: number
  walPaused: boolean
}

export class ReaderPool {
  private readonly config: SqliteStorageConfig
  private readonly domains: Domains
  private readonly lifecycle: Lifecycle
  private readonly barrier: WriteBarrier
  private readonly byDomain = new Map<string, DomainReaders>()
  private readonly waiting: WaitingQueue<Reserved>
  private readonly places: Places
  private reservedBytes = 0
  private readerCount = 0
  private readerGeneration = 0
  private readonly started = new Map<string, { opened: number; stayed: number }>()
  private tokenCounter = 0
  private closing = false

  constructor(
    config: SqliteStorageConfig,
    domains: Domains,
    lifecycle: Lifecycle,
    barrier: WriteBarrier,
  ) {
    this.barrier = barrier
    this.config = config
    this.places = new Places({
      perShare: config.readQueuePerShare,
      perDomain: config.readQueuePerDomain,
      global: config.readQueueGlobal,
    })
    this.waiting = new WaitingQueue<Reserved>(
      { fit: need => this.fit(need), take: need => this.reserve(need) },
      { perDomain: config.readQueuePerDomain, global: config.readQueueGlobal },
    )
    this.domains = domains
    this.lifecycle = lifecycle
  }

  read(job: ReadJob): Promise<ReadOutcome> {
    if (this.closing || this.lifecycle.closing) return Promise.resolve(unavailable('closing'))
    const started =
      /* wall-clock: operation-timing -- The read deadline is a monotonic duration from the call (SPEC 9.2 step 9). */ performance.now()
    const { readQueueTimeoutMs } = this.config
    const acquired = this.waiting.acquire(
      { domain: job.domain, share: job.share, bytes: job.handler.maxOutputBytes },
      readQueueTimeoutMs,
      job.signal,
    )
    const answer = (acquired: Acquired): ReadOutcome | Promise<ReadOutcome> => {
      if (acquired.kind !== 'granted') return READ_REFUSAL[acquired.kind]
      return new Promise<ReadOutcome>(resolve => {
        const task: Task = new Task(job, resolve, acquired.release, () => this.aborted(task))
        const elapsed =
          /* wall-clock: operation-timing -- What is left of the read deadline after the wait for a reservation (SPEC 9.2 step 9). */ performance.now() -
          started
        const left = Math.max(0, readQueueTimeoutMs - elapsed)
        task.startTimer(left, () => this.queueExpired(task))
        void this.enqueue(task)
      })
    }
    if (acquired instanceof Promise) return acquired.then(answer)
    return Promise.resolve(answer(acquired))
  }

  async closeAll(): Promise<void> {
    this.closing = true
    this.waiting.close()
    const closing: Promise<void>[] = []
    for (const d of this.byDomain.values()) {
      this.drain(d, unavailable('closing'))
      for (const reader of d.readers) closing.push(this.retire(reader))
    }
    await Promise.all(closing)
  }

  readsPending(domain: string): boolean {
    return this.places.holds(domain)
  }

  liveReaders(): readonly LiveReader[] {
    const live: LiveReader[] = []
    for (const [domain, d] of this.byDomain)
      for (const reader of d.readers)
        live.push({
          domain,
          scope: reader.entry.scope,
          workerGeneration: reader.generation,
          leaseName: reader.leaseName,
          busy: reader.state === 'busy' || reader.state === 'starting',
        })
    return live
  }

  pauseDispatch(domain: string): void {
    const d = this.domainState(domain)
    if (d.walPaused) return
    d.walPaused = true
    d.pauses += 1
  }

  resumeDispatch(domain: string): void {
    const d = this.domainState(domain)
    if (!d.walPaused) return
    d.walPaused = false
    d.pauses -= 1
    this.pump(domain)
  }

  async pauseForMigration(domain: string): Promise<() => void> {
    const d = this.domainState(domain)
    d.pauses += 1
    await Promise.all(d.readers.map(reader => this.disconnect(reader)))
    d.schema += 1
    this.startsOf(domain).stayed += d.readers.filter(reader => reader.state === 'reconnect').length
    let resumed = false
    return () => {
      if (resumed) return
      resumed = true
      d.pauses -= 1
      this.pump(domain)
    }
  }

  private fit(need: Reserved): Fit {
    const counted = this.places.fit(need)
    if (counted !== 'fits') return counted
    return this.reservedBytes + need.bytes <= this.config.globalReadResultBytes ? 'fits' : 'global'
  }

  private reserve(need: Reserved): () => void {
    const giveCount = this.places.take(need)
    this.reservedBytes += need.bytes
    return () => {
      giveCount()
      this.reservedBytes -= need.bytes
    }
  }

  private domainState(domain: string): DomainReaders {
    let d = this.byDomain.get(domain)
    if (d === undefined) {
      d = { queue: [], readers: [], schema: 0, pauses: 0, walPaused: false }
      this.byDomain.set(domain, d)
    }
    return d
  }

  /** Opens the domain of a read that needs it; false when the read ended here instead. */
  private async opened(task: Task): Promise<boolean> {
    const { domain } = task.job
    const closed = this.domains.exclusive(domain) && this.domains.peekReady(domain) === null
    if (!closed && this.domains.readable(domain) !== null) return true
    const outcome = await this.domains.ensure(domain, null).catch(() => null)
    if (outcome === null) this.endQueued(task, unavailable('read_failed', 'provider_error'))
    else if (task.settled) task.finish()
    else if (outcome.kind === 'closing') this.endQueued(task, unavailable('closing'))
    else if (outcome.kind === 'quarantined') this.endQueued(task, unavailable('domain_quarantined'))
    else if (outcome.kind !== 'ready') this.endQueued(task, unavailable('domain_unavailable'))
    else return true
    return false
  }

  private async enqueue(task: Task): Promise<void> {
    const { job } = task
    if (!(await this.opened(task))) return
    const verified = this.domains.readable(job.domain)
    if (verified === null || scopeKey(verified.scope) !== scopeKey(job.scope))
      return this.endQueued(
        task,
        unavailable(this.closing || this.lifecycle.closing ? 'closing' : 'domain_unavailable'),
      )
    const writer = this.domains.writeSetReader(job.domain)
    if (writer !== null) return this.runThrough(task, writer)
    this.park(this.domainState(job.domain), task, false)
    this.pump(job.domain)
  }

  /** The write set of the domain is open: only its own connection sees what was answered. */
  private async runThrough(task: Task, writer: WriterClient): Promise<void> {
    task.phase = 'assigned'
    let outcome: ReadOutcome
    const unhold = this.domains.hold(task.job.domain)
    try {
      const handler = specOf(task.job.handler)
      const reply = writer.request<ReaderReply>(
        { kind: 'read', handler, input: task.job.input },
        () => this.began(task),
      )
      outcome = this.outcomeOf(await reply)
    } catch (error) {
      outcome = unavailable(error instanceof WorkerExited ? 'worker_exited' : 'read_failed')
    } finally {
      unhold()
    }
    task.settle(outcome)
    task.finish()
  }

  private park(d: DomainReaders, task: Task, front: boolean): void {
    task.phase = 'queued'
    if (front) d.queue.unshift(task)
    else d.queue.push(task)
    task.leaveQueue = () => {
      const at = d.queue.indexOf(task)
      if (at >= 0) d.queue.splice(at, 1)
    }
  }

  private endQueued(task: Task, outcome: ReadOutcome): void {
    task.leaveQueue?.()
    task.settle(outcome)
    task.finish()
  }

  /** From here the deadline is that of the read itself; what came before was bounded by the queue time. */
  private began(task: Task): void {
    if (task.settled) return
    task.phase = 'dispatched'
    task.startTimer(this.config.readObservationMs, () => task.settle(unavailable('read_timeout')))
  }

  private queueExpired(task: Task): void {
    if (task.phase === 'dispatched') return
    if (task.phase === 'queued') this.endQueued(task, unavailable('queue_timeout'))
    else task.settle(unavailable('queue_timeout'))
  }

  private aborted(task: Task): void {
    if (task.phase === 'queued') this.endQueued(task, { kind: 'cancelled' })
    else task.settle({ kind: 'cancelled' })
  }

  private drain(d: DomainReaders, outcome: ReadOutcome): void {
    for (const task of d.queue.splice(0)) {
      task.settle(outcome)
      task.finish()
    }
  }

  private pump(domain: string): void {
    const d = this.domainState(domain)
    for (;;) {
      const task = d.queue[0]
      if (task === undefined || d.pauses > 0) return
      if (this.closing || this.lifecycle.closing) return this.drain(d, unavailable('closing'))
      const entry = this.domains.readable(domain)
      if (entry === null || scopeKey(entry.scope) !== scopeKey(task.job.scope)) {
        d.queue.shift()
        task.settle(unavailable('domain_unavailable'))
        task.finish()
        continue
      }
      const reader = this.acquire(d, entry)
      if (reader === null) return
      if (reader === 'start-failed') {
        this.endQueued(task, unavailable('read_failed', 'worker_start_failed'))
        continue
      }
      d.queue.shift()
      task.leaveQueue = null
      task.phase = 'assigned'
      void (reader instanceof WriterClient
        ? this.runThrough(task, reader)
        : this.run(d, task, reader))
    }
  }

  private pumpAll(): void {
    for (const [domain, d] of this.byDomain) if (d.queue.length > 0) this.pump(domain)
  }

  private acquire(d: DomainReaders, entry: VerifiedDomain): ReaderAcquisition {
    for (const reader of d.readers) if (this.taken(d, entry, reader)) return reader
    if (d.readers.length >= this.config.maxReadWorkersPerDomain) return null
    if (!this.hasSlot()) {
      this.domains.readerFoundNoSlot()
      const writer = this.domains.readyWriter(entry.domain)
      if (writer !== null) return writer
      if (!d.readers.some(({ state }) => state === 'busy' || state === 'starting'))
        this.freeSlot(entry.domain)
      return null
    }
    return this.spawn(d, entry)
  }

  private taken(d: DomainReaders, entry: VerifiedDomain, reader: PoolReader): boolean {
    if (reader.state !== 'idle' && reader.state !== 'reconnect') return false
    // A tag that no longer fits isolates the connection. It is closed, never relabelled.
    const stale = reader.state === 'idle' && reader.schema !== d.schema
    if (reader.entry !== entry || stale || reader.boundScope !== scopeKey(entry.scope)) {
      void this.retire(reader)
      return false
    }
    this.stopIdle(reader)
    reader.schema = d.schema
    reader.state = reader.state === 'reconnect' ? 'starting' : 'busy'
    return true
  }

  private hasSlot(): boolean {
    const limit = this.domains.workerLimit()
    const kept = this.config.reservedWriterSlots + this.domains.sharedOfReaders()
    return this.readerCount < limit - kept && this.domains.writerSlots() + this.readerCount < limit
  }

  private freeSlot(domain: string): void {
    if (this.retireIdle() === null) void this.domains.yieldIdle(domain)
  }

  count(): number {
    return this.readerCount
  }

  retireIdle(): Promise<void> | null {
    for (const d of this.byDomain.values())
      for (const reader of d.readers)
        if (reader.state === 'idle' || reader.state === 'reconnect') return this.retire(reader)
    return null
  }

  slotFreed(): void {
    this.pumpAll()
  }

  private spawn(d: DomainReaders, entry: VerifiedDomain): ReaderAcquisition {
    this.readerGeneration += 1
    const generation = this.readerGeneration
    let leased: { name: string; lease: object }
    try {
      leased = this.domains.admitReader(entry.domain, generation)
    } catch {
      this.lifecycle.closing = true
      return null
    }
    const reader: PoolReader = {
      client: undefined as unknown as ReaderClient,
      domain: entry.domain,
      entry,
      generation,
      leaseName: leased.name,
      lease: leased.lease,
      schema: d.schema,
      boundScope: null,
      state: 'starting',
      idleTimer: null,
      loaded: new Set(),
      waiters: [],
    }
    try {
      reader.client = new ReaderClient(
        {
          file: this.domains.fileOf(entry.domain),
          domain: entry.domain,
          lockWaitMs: this.config.lockWaitMs,
          generation,
          statementReadings: this.config.statementReadings === true,
        },
        () => this.exited(d, reader),
        deltas => this.domains.noteStatements(entry.domain, deltas),
        this.domains.workerCode,
      )
    } catch {
      this.domains.releaseLease(leased.lease)
      return 'start-failed'
    }
    d.readers.push(reader)
    this.readerCount += 1
    this.startsOf(entry.domain).opened += 1
    return reader
  }

  private startsOf(domain: string): { opened: number; stayed: number } {
    let starts = this.started.get(domain)
    if (starts === undefined) {
      starts = { opened: 0, stayed: 0 }
      this.started.set(domain, starts)
    }
    return starts
  }

  /** How often a read Worker of each domain started, and how often one stayed across a migration. */
  readerCounts(): StorageReaderCount[] {
    return [...this.started]
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([domain, { opened, stayed }]) => ({ domain, opened, stayed }))
  }

  private exited(d: DomainReaders, reader: PoolReader): void {
    this.stopIdle(reader)
    const at = d.readers.indexOf(reader)
    if (at >= 0) d.readers.splice(at, 1)
    this.readerCount -= 1
    this.domains.releaseLease(reader.lease)
    this.domains.readerAtRest()
    this.pumpAll()
    this.domains.readerLeft()
  }

  private async run(d: DomainReaders, task: Task, reader: PoolReader): Promise<void> {
    const { job } = task
    if (reader.state === 'starting' && !(await this.openConnection(reader))) {
      void this.retire(reader)
      task.settle(unavailable(this.closing ? 'closing' : 'domain_unavailable'))
      task.finish()
      return
    }
    if (task.settled) {
      this.release(reader)
      task.finish()
      return
    }
    if (this.isClosing(reader)) {
      this.park(d, task, true)
      this.pump(job.domain)
      return
    }
    const unloaded = await this.loadHandler(reader, job.handler)
    if (unloaded !== null) {
      if (unloaded.reason === 'worker_exited') void this.retire(reader)
      else this.release(reader)
      task.settle(unloaded)
      task.finish()
      return
    }
    const release = await this.holdBarrier(task)
    if (task.settled || reader.state === 'closing') {
      release?.()
      if (task.settled) {
        // Withdrawn before anything was sent: the connection is clean and goes back.
        this.release(reader)
        task.finish()
      } else {
        this.park(d, task, true)
        this.pump(job.domain)
      }
      return
    }
    this.began(task)
    const releaseBarrier = this.boundedHold(release)
    const spec = specOf(job.handler)
    this.tokenCounter += 1
    const token = `${String(reader.generation)}:${String(this.tokenCounter)}`
    let outcome: ReadOutcome
    let reusable = true
    try {
      const reply = await reader.client.call(
        { kind: 'read', handler: spec, input: job.input },
        token,
      )
      if (reply.kind === 'read_failed' && reply.fatal === true) reusable = false
      outcome = this.outcomeOf(reply)
    } catch (error) {
      reusable = false
      outcome = unavailable(error instanceof WorkerExited ? 'worker_exited' : 'read_failed')
    }
    releaseBarrier()
    if (reusable) this.release(reader)
    else void this.retire(reader)
    task.settle(outcome)
    task.finish()
    this.pump(job.domain)
  }

  private async loadHandler(
    reader: PoolReader,
    handler: ReadHandlerDescriptor,
  ): Promise<Extract<ReadOutcome, { kind: 'unavailable' }> | null> {
    const key = `${handler.codeDigest}\n${handler.moduleUrl}`
    if (reader.loaded.has(key)) return null
    this.tokenCounter += 1
    let reply: ReaderReply
    try {
      reply = await reader.client.call(
        { kind: 'load', handler: { moduleUrl: handler.moduleUrl, codeDigest: handler.codeDigest } },
        `${String(reader.generation)}:${String(this.tokenCounter)}`,
      )
    } catch (error) {
      return {
        kind: 'unavailable',
        reason: error instanceof WorkerExited ? 'worker_exited' : 'read_failed',
        diagnostic: error instanceof WorkerExited ? 'worker_exited' : 'read_failed',
      }
    }
    if (reply.kind !== 'loaded')
      return {
        kind: 'unavailable',
        reason: 'read_failed',
        diagnostic: reply.kind === 'read_failed' ? reply.diagnostic : 'provider_error',
      }
    reader.loaded.add(key)
    return null
  }

  private async holdBarrier(task: Task): Promise<(() => void) | null> {
    if (task.job.handler.ordering !== 'domain-serial') return null
    const hold = await this.barrier.acquire(task.job.domain, { signal: task.withdraw.signal })
    return hold.kind === 'granted' ? hold.release : null
  }

  private boundedHold(release: (() => void) | null): () => void {
    if (release === null) return () => undefined
    const deadline = setTimeout(release, this.config.readObservationMs)
    return () => {
      clearTimeout(deadline)
      release()
    }
  }

  private outcomeOf(reply: ReaderReply): ReadOutcome {
    switch (reply.kind) {
      case 'read':
        return { kind: 'read', output: reply.output, bytes: reply.bytes }
      case 'schema_unavailable':
        return unavailable('schema_unavailable')
      case 'read_limit':
        return unavailable('read_limit')
      case 'read_failed':
        return unavailable('read_failed', reply.diagnostic)
      default:
        return unavailable('read_failed', 'provider_error')
    }
  }

  private async openConnection(reader: PoolReader): Promise<boolean> {
    this.tokenCounter += 1
    let reply: ReaderReply
    try {
      reply = await reader.client.call(
        { kind: 'open' },
        `${String(reader.generation)}:${String(this.tokenCounter)}`,
      )
    } catch {
      return false
    }
    if (reply.kind !== 'ready') return false
    let bound: StorageScope | null = null
    try {
      bound = decodeScope(JSON.parse(reply.scope))
    } catch {
      bound = null
    }
    if (bound === null || scopeKey(bound) !== scopeKey(reader.entry.scope)) return false
    reader.boundScope = scopeKey(bound)
    if (reader.state !== 'closing') reader.state = 'busy'
    return true
  }

  private release(reader: PoolReader): void {
    if (reader.state === 'closing') return
    if (this.closing || this.lifecycle.closing) return void this.retire(reader)
    reader.state = 'idle'
    this.idleFrom(reader)
    this.freed(reader)
    this.pump(reader.domain)
    this.domains.readerAtRest()
    this.pumpAll()
    this.domains.roomForFirstThread()
  }

  private idleFrom(reader: PoolReader): void {
    reader.idleTimer = setTimeout(() => void this.retire(reader), this.config.readerIdleMs)
    reader.idleTimer.unref()
  }

  private whenFree(reader: PoolReader): Promise<void> {
    return new Promise(resolve => reader.waiters.push(resolve))
  }

  private freed(reader: PoolReader): void {
    for (const waiter of reader.waiters.splice(0)) waiter()
  }

  /** Before a migration: the Worker finishes what it holds, then only its connection closes. */
  private async disconnect(reader: PoolReader): Promise<void> {
    while (reader.state === 'busy' || reader.state === 'starting') await this.whenFree(reader)
    if (reader.state === 'closing') return reader.client.exited
    if (reader.state === 'reconnect') return
    this.stopIdle(reader)
    reader.state = 'busy'
    this.tokenCounter += 1
    let reply: ReaderReply
    try {
      reply = await reader.client.call(
        { kind: 'disconnect' },
        `${String(reader.generation)}:${String(this.tokenCounter)}`,
      )
    } catch {
      return this.retire(reader)
    }
    if (reply.kind !== 'closed' || this.isClosing(reader)) return this.retire(reader)
    reader.state = 'reconnect'
    this.idleFrom(reader)
    this.freed(reader)
  }

  private stopIdle(reader: PoolReader): void {
    if (reader.idleTimer !== null) clearTimeout(reader.idleTimer)
    reader.idleTimer = null
  }

  private isClosing(reader: PoolReader): boolean {
    return reader.state === 'closing'
  }

  private retire(reader: PoolReader): Promise<void> {
    this.stopIdle(reader)
    reader.state = 'closing'
    this.freed(reader)
    return reader.client.close()
  }
}
