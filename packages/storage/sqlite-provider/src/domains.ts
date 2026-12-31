import { mkdir, rm, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { isOwnerDomain } from '@omne-harness/sql-contract'
import type {
  CloseLeasePort,
  SqlMaterialCatalog,
  StorageScope,
  StorageWriterCount,
} from '@omne-harness/sql-contract'
import { claimWriter, releaseWriter } from './claims.ts'
import { domainFilesUnder } from './domain-file.ts'
import type { ReportLatch } from './close.ts'
import type { SqliteStorageConfig } from './config.ts'
import type { Durability } from './durability.ts'
import { scopeKey } from './fields.ts'
import type {
  FileIdentity,
  OpenReply,
  RegistrationSpec,
  SettleReply,
  SettledSet,
  WalState,
  WriteSetNote,
} from './worker/protocol.ts'
import type { StatementDelta } from './worker/statements.ts'
import { letGoOfOldest, touch, WriterCounts } from './retained.ts'
import { SeatTable, type SeatRules } from './seats.ts'
import { WriterClient } from './writer-client.ts'
import { WriterLine } from './writer-line.ts'
import { ownThread, SharedThreads, type WriterHome } from './writer-threads.ts'

export type Lifecycle = { closing: boolean }

export type CloseHooks = Readonly<{
  latch: ReportLatch
  readGate: Readonly<{ pause(domain: string): void; resume(domain: string): void }>
  readers: Readonly<{
    count(): number
    readsPending(domain: string): boolean
    retireIdle(): Promise<void> | null
    slotFreed(): void
  }>
  durability: Pick<Durability, 'sent' | 'scoped' | 'brokenOf' | 'broke'>
  statements(domain: string, deltas: readonly StatementDelta[]): void
  settled(domain: string, set: SettledSet): void
}>

export const WRITE_SET_LOST = 'write_set_lost'

/** What the control side knows of the write set of a domain, from what its writer said last. */
type WriteSetState = { open: boolean; flight: Promise<string | null> | null }

const setAtRest = (writeSet: WriteSetState): boolean => !writeSet.open && writeSet.flight === null

type Left = 'yielded' | 'idled'

export type Hold = { (): void; held: boolean }

type LiveWorker = {
  readonly domain: string
  readonly leaseName: string
  readonly client: WriterClient
  scope: StorageScope | null
}

export type ReadyDomain = {
  readonly state: 'ready'
  readonly domain: string
  readonly client: WriterClient
  readonly scope: StorageScope
  readonly singletons: readonly string[]
  readonly leaseName: string
  readonly wal: { state: WalState }
  readonly writeSet: WriteSetState
  readonly file: FileIdentity | undefined
  readonly since: number
}

export type VerifiedDomain = Readonly<{ domain: string; scope: StorageScope }>

type OpeningDomain = {
  readonly state: 'opening'
  readonly opening: Promise<OpenOutcome>
}

type QuarantinedDomain = { readonly state: 'quarantined'; readonly diagnostic: string }

type Entry = ReadyDomain | OpeningDomain | QuarantinedDomain

export type OpenOutcome =
  | Readonly<{ kind: 'ready'; entry: ReadyDomain; created: RegistrationSpec | null }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'quarantined'; diagnostic: string }>
  | Readonly<{ kind: 'failed'; diagnostic: string }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>
  | Readonly<{ kind: 'closing' }>

const hex = (text: string): string => Buffer.from(text, 'utf8').toString('hex')

let providerCounter = 0

type Presence = Readonly<{ kind: 'present' | 'missing' | 'unknown'; file: string }>

export const NO_SLOT = { kind: 'failed', diagnostic: 'no_worker_slot' } as const

/** A file that was seen missing before an open began. Only such a file may be removed again. */
type SeenMissing = Presence & Readonly<{ kind: 'missing' }>

async function presence(file: string): Promise<Presence> {
  try {
    await stat(file)
    return { kind: 'present', file }
  } catch (error) {
    const missing = (error as { code?: unknown } | null)?.code === 'ENOENT'
    return { kind: missing ? 'missing' : 'unknown', file }
  }
}

const seenMissing = (seen: Presence): seen is SeenMissing => seen.kind === 'missing'

type Opened = Readonly<{
  domain: string
  before: Presence
  create: RegistrationSpec | null
  client: WriterClient | null
  reply: OpenReply
  leaseName: string
  wal: { state: WalState }
  writeSet: WriteSetState
}>

export function notOpened(reply: Exclude<OpenReply, { kind: 'quarantined' }>): OpenOutcome {
  if (reply.kind === 'absent') return { kind: 'absent' }
  if (reply.kind === 'unknown') return { kind: 'unknown', diagnostic: reply.diagnostic }
  if (reply.kind === 'ready') return { kind: 'failed', diagnostic: 'worker_unavailable' }
  return { kind: 'failed', diagnostic: reply.diagnostic }
}

export class Domains {
  private readonly entries = new Map<string, Entry>()
  private readonly config: SqliteStorageConfig
  private readonly catalog: SqlMaterialCatalog
  readonly workerCode: SqlMaterialCatalog['workerCode']
  private readonly leases: CloseLeasePort
  private readonly lifecycle: Lifecycle
  private readonly hooks: CloseHooks
  private readonly providerGeneration: number
  private readonly workers = new Map<string, LiveWorker>()
  private workerGeneration = 0
  private readonly reserved = { owner: 0, other: 0 }
  private limit: number
  private pressed = 0
  private pressedNow = 0
  private readerStarved = false
  private readonly heldAt = new Map<string, number>()
  private readonly holds = new Map<string, number>()
  private readonly parked = new Map<string, Set<Hold>>()
  private readonly lastHeld = new Map<string, number>()
  private holdClock = 0
  private readonly departing = new Map<string, Promise<void>>()
  private readonly verified = new Map<string, VerifiedDomain>()
  private readonly resting = new Map<string, NodeJS.Timeout>()
  private idler: ((domain: string, scope: StorageScope) => void) | undefined = undefined
  private readonly writers: WriterCounts
  private readonly retained: number
  private readonly seats: SeatTable
  private readonly line: WriterLine
  private readonly shared: Readonly<{ threads: SharedThreads; most: number; open: number }> | null

  constructor(
    config: SqliteStorageConfig,
    catalog: SqlMaterialCatalog,
    leases: CloseLeasePort,
    lifecycle: Lifecycle,
    hooks: CloseHooks,
    seatRules: Partial<Pick<SeatRules, 'yieldRule' | 'order'>> = {},
  ) {
    this.hooks = hooks
    this.config = config
    this.fileOf = domainFilesUnder(config.storageRoot)
    this.limit = config.maxWorkers
    this.catalog = catalog
    this.workerCode = catalog.workerCode
    this.leases = leases
    this.lifecycle = lifecycle
    this.retained = config.maxRetainedDomains ?? Infinity
    this.writers = new WriterCounts(this.retained, domain => this.isOpen(domain))
    providerCounter += 1
    this.providerGeneration = providerCounter
    const { ownerWriterThreads, maxOwnerWriters } = config
    this.shared =
      ownerWriterThreads === undefined || maxOwnerWriters === undefined
        ? null
        : {
            threads: new SharedThreads(catalog, config.writerIdleMs ?? 0, {
              mayGrow: () => this.threadFits(),
              ended: () => this.slotFreed(),
            }),
            most: ownerWriterThreads,
            open: maxOwnerWriters,
          }
    const rules: SeatRules = {
      minStayMs: config.writerMinStayMs ?? 0,
      waitMs: config.slotWaitMs ?? 0,
      ...seatRules,
    }
    this.seats = new SeatTable(rules, {
      free: () => this.seatFree(),
      slots: () => this.shared?.open ?? this.limit - (this.config.reservedReaderSlots ?? 0),
      took: domain => {
        this.reserved.owner += 1
        this.activateParked(domain)
      },
      busy: domain => this.holds.has(domain),
      usedAt: domain => this.heldAt.get(domain),
      takeBack: domain => this.takeBackSeat(domain),
      marked: domain => this.writers.count(domain, 'marked'),
    })
    this.line = new WriterLine(
      {
        takeIfFree: domain => this.takeFreeSlot(domain),
        yieldAtRest: domain => this.leftAtRest(domain, this.full()),
        claimSeat: () => this.claimSeat(),
        longestAtWork: () => this.longestAtWork(),
        leaveOnceQuiet: domain => void this.takeBackSeat(domain),
        now: () => this.heldNow(),
        closing: () => this.lifecycle.closing,
      },
      rules.minStayMs,
    )
  }

  private isLeaving(domain: string): boolean {
    return this.seats.isLeaving(domain) || this.line.isLeaving(domain)
  }

  private slotFreed(): void {
    this.line.wake()
    this.hooks.readers.slotFreed()
  }

  onIdle(listener: (domain: string, scope: StorageScope) => void): void {
    this.idler = listener
  }

  noteStatements(domain: string, deltas: readonly StatementDelta[]): void {
    this.hooks.statements(domain, deltas)
  }

  readonly fileOf: (domain: string) => string

  async presenceOf(domain: string): Promise<Presence['kind']> {
    return (await presence(this.fileOf(domain))).kind
  }

  admitReader(domain: string, generation: number): { name: string; lease: object } {
    const name = `storage/${String(this.providerGeneration)}/reader/${hex(domain)}.sqlite/${String(generation)}`
    return { name, lease: this.leases.admit(name) }
  }

  releaseLease(lease: object): void {
    this.hooks.latch.release(() => this.leases.release(lease))
  }

  hold(domain: string): Hold {
    let ended = false
    const end = (): void => {
      if (ended) return
      ended = true
      if (end.held) return this.releaseHold(domain)
      const set = this.parked.get(domain)
      set?.delete(end)
      if (set !== undefined && set.size === 0) this.parked.delete(domain)
    }
    end.held = !this.isLeaving(domain)
    if (!end.held) {
      const set = this.parked.get(domain) ?? new Set<Hold>()
      set.add(end)
      this.parked.set(domain, set)
    } else {
      this.holds.set(domain, (this.holds.get(domain) ?? 0) + 1)
      this.holdClock += 1
      this.lastHeld.set(domain, this.holdClock)
      if (isOwnerDomain(domain)) this.seats.wake(this.heldNow())
    }
    return end
  }

  private activateParked(domain: string): void {
    const set = this.parked.get(domain)
    if (set === undefined) return
    this.parked.delete(domain)
    for (const end of set) end.held = true
    this.holds.set(domain, (this.holds.get(domain) ?? 0) + set.size)
    this.holdClock += 1
    this.lastHeld.set(domain, this.holdClock)
  }

  private releaseHold(domain: string): void {
    this.heldAt.set(domain, this.heldNow())
    const left = (this.holds.get(domain) ?? 1) - 1
    if (left > 0) return void this.holds.set(domain, left)
    this.holds.delete(domain)
    if (this.isLeaving(domain)) void this.takeBackSeat(domain)
    else {
      if (isOwnerDomain(domain)) this.seats.wake(this.heldNow())
      if (!this.seats.isLeaving(domain)) this.restUntilIdle(domain)
      this.roomForFirstThread()
      this.line.wake()
    }
  }

  opens(domain: string): number {
    return this.writers.opened(domain)
  }

  private restUntilIdle(domain: string): void {
    const idleMs = this.config.writerIdleMs ?? 0
    if (idleMs === 0 || this.lifecycle.closing) return
    clearTimeout(this.resting.get(domain))
    const timer = setTimeout(() => {
      this.resting.delete(domain)
      const entry = this.entries.get(domain)
      if (entry?.state !== 'ready' || this.holds.has(domain)) return
      if (!setAtRest(entry.writeSet) || entry.wal.state !== 'normal')
        return this.restUntilIdle(domain)
      if (this.idler !== undefined) return this.idler(domain, entry.scope)
      void this.release(domain, 'idled')
    }, idleMs)
    timer.unref()
    this.resting.set(domain, timer)
  }

  writerSlots(): number {
    return this.otherWriters() + (this.shared === null ? this.ownerWriters() : this.sharedSlots())
  }

  /** What the shared threads take of the slots readers may use: all, but at the least limit one is of those kept for writers. */
  sharedOfReaders(): number {
    if (this.shared === null) return 0
    const least = this.limit - this.config.reservedWriterSlots < 2
    return Math.max(0, this.sharedSlots() - (least ? 1 : 0))
  }

  private otherWriters(): number {
    return this.workers.size + this.reserved.owner + this.reserved.other - this.ownerWriters()
  }

  private sharedSlots(): number {
    const live = this.shared?.threads.count() ?? 0
    return Math.max(live, Math.min(this.ownerWriters(), this.sharedAtHalf()))
  }

  private sharedAtHalf(): number {
    const halfForReaders = Math.floor((this.limit - this.config.reservedWriterSlots) / 2)
    return Math.max(1, Math.min(this.shared?.most ?? 0, halfForReaders))
  }

  private threadFits(): boolean {
    const live = this.shared?.threads.count() ?? 0
    const used = this.otherWriters() + live + this.hooks.readers.count()
    return live < this.sharedAtHalf() && used < this.limit
  }

  private async roomForThread(domain: string): Promise<void> {
    if (this.shared === null || !isOwnerDomain(domain) || this.threadFits()) return
    const wanted = Math.min(this.ownerWriters(), this.sharedAtHalf())
    if (this.shared.threads.count() < wanted) await this.hooks.readers.retireIdle()
  }

  private homeOf(domain: string): WriterHome {
    if (this.shared === null || !isOwnerDomain(domain)) return ownThread(this.catalog)
    return this.shared.threads.home()
  }

  private ownerWriters(): number {
    let live = this.reserved.owner
    for (const { domain } of this.workers.values()) if (isOwnerDomain(domain)) live += 1
    return live
  }

  private heldNow(): number {
    return /* wall-clock: operation-timing -- How long ago a writer was held is a monotonic duration. */ performance.now()
  }

  workerLimit(): number {
    return this.limit
  }

  limitWorkers(most: number): Promise<void> {
    const least = this.config.reservedWriterSlots + 1
    this.limit = Math.min(Math.max(most, least), this.config.maxWorkers)
    this.slotFreed()
    this.seats.wake(this.heldNow())
    return this.trim()
  }

  readerFoundNoSlot(): void {
    this.readerStarved = true
  }

  roomForFirstThread(): void {
    if (this.shared === null || !this.seats.awaited() || this.seatFree()) return
    void this.roomMade(null, true)?.then(() => this.roomForFirstThread())
  }

  readerLeft(): void {
    this.seats.wake(this.heldNow())
  }

  readerAtRest(): void {
    this.line.wake()
  }

  private idleWriter(domain: string): ReadyDomain | null {
    const entry = this.entries.get(domain)
    if (entry?.state !== 'ready' || this.holds.has(domain)) return null
    return entry.wal.state === 'normal' ? entry : null
  }

  /** The seats as SlotSeats models them: who is seated, held, leaving, and who waits. */
  seatState(): Readonly<{
    seated: readonly string[]
    held: readonly string[]
    leaving: readonly string[]
    waiting: readonly string[]
    taken: number
  }> {
    const state = this.seats.state()
    return {
      ...state,
      held: [...this.holds.keys()],
      taken: this.writerCounts().reduce((sum, writer) => sum + writer.yielded, 0),
    }
  }

  workerState(): Readonly<{ limit: number; used: number; waiting: number }> {
    const waiting = this.pressed + (this.readerStarved ? 1 : 0)
    this.pressed = this.pressedNow
    this.readerStarved = false
    return { limit: this.limit, used: this.writerSlots() + this.hooks.readers.count(), waiting }
  }

  private trim(): Promise<void> {
    const fits = this.writerSlots() + this.hooks.readers.count() <= this.limit
    if (this.lifecycle.closing || fits) return Promise.resolve()
    const leaving = this.departing.values().next()
    const done =
      leaving.done !== true
        ? leaving.value
        : (this.hooks.readers.retireIdle() ??
          (this.shared === null ? this.seats.shrink(this.heldNow()) : null) ??
          this.roomMade(null, true))
    return done?.then(() => this.trim()) ?? Promise.resolve()
  }

  private idleOldestFirst(except: string | null): ReadyDomain[] {
    const idle = [...this.entries.values()].filter(
      (entry): entry is ReadyDomain =>
        entry.state === 'ready' &&
        entry.domain !== except &&
        !this.holds.has(entry.domain) &&
        entry.wal.state === 'normal' &&
        !isOwnerDomain(entry.domain),
    )
    const heldAt = (entry: ReadyDomain): number => this.lastHeld.get(entry.domain) ?? 0
    return idle.sort((left, right) => heldAt(left) - heldAt(right))
  }

  writerCounts(): StorageWriterCount[] {
    return this.writers.rows()
  }

  private leave({ domain, client }: ReadyDomain, why?: Left): Promise<void> {
    if (why !== undefined) this.writers.count(domain, why)
    this.usedNow(domain)
    this.entries.delete(domain)
    this.lastHeld.delete(domain)
    this.heldAt.delete(domain)
    const gone = client.close().then(() => {
      if (this.departing.get(domain) === gone) this.departing.delete(domain)
    })
    this.departing.set(domain, gone)
    return gone
  }

  yieldIdle(except: string | null): Promise<void> | null {
    return this.yieldResting(except) ?? this.claimSeat()
  }

  private claimSeat(): Promise<void> | null {
    return this.shared === null ? this.seats.claim(this.heldNow()) : null
  }

  private yieldResting(except: string | null): Promise<void> | null {
    const leaving = this.departing.values().next()
    if (leaving.done !== true) return leaving.value
    const idle = this.idleOldestFirst(except)
    const atRest = idle.find(entry => setAtRest(entry.writeSet))
    if (atRest !== undefined) return this.leave(atRest, 'yielded')
    const [oldest] = idle
    return oldest === undefined ? null : this.settleWriteSet(oldest.domain).then(() => undefined)
  }

  private longestAtWork(): ReadyDomain | null {
    let longest: ReadyDomain | null = null
    for (const entry of this.entries.values()) {
      if (entry.state !== 'ready' || isOwnerDomain(entry.domain) || !this.holds.has(entry.domain))
        continue
      if (longest === null || entry.since < longest.since) longest = entry
    }
    return longest
  }

  async release(domain: string, why?: Left): Promise<boolean> {
    await this.departing.get(domain)
    if (!this.entries.has(domain)) return true
    const entry = this.idleWriter(domain)
    if (entry === null || !setAtRest(entry.writeSet)) return false
    await this.leave(entry, why)
    return true
  }

  private full(): boolean {
    return this.writerSlots() + this.hooks.readers.count() >= this.limit
  }

  private slotFree(): boolean {
    return !this.full() && this.writerSlots() < this.limit - (this.config.reservedReaderSlots ?? 0)
  }

  private leftAtRest(except: string | null, readersToo: boolean): Promise<void> | null {
    const leaving = this.departing.values().next().value
    return (
      leaving ?? (readersToo ? this.hooks.readers.retireIdle() : null) ?? this.yieldResting(except)
    )
  }

  private roomMade(except: string | null, readersToo: boolean): Promise<void> | null {
    return this.leftAtRest(except, readersToo) ?? this.claimSeat()
  }

  private seatFree(): boolean {
    if (this.shared !== null && this.sharedSlots() > 0)
      return this.ownerWriters() < this.shared.open
    return this.slotFree()
  }

  private takeFreeSlot(domain: string): boolean {
    if (this.lifecycle.closing || !this.slotFree()) return false
    this.reserved.other += 1
    this.activateParked(domain)
    return true
  }

  private async takeSlot(domain: string, until: number): Promise<boolean> {
    if (isOwnerDomain(domain)) return this.takeSeat(domain)
    if (this.lifecycle.closing) return false
    const taken = this.line.take(domain, until - this.heldNow())
    if (taken === true) return true
    this.pressed += 1
    this.pressedNow += 1
    try {
      return await taken
    } finally {
      this.pressedNow -= 1
    }
  }

  private async takeSeat(domain: string): Promise<boolean> {
    if (this.lifecycle.closing) return false
    const taken = this.seats.take(domain, this.heldNow())
    if (taken === true) return true
    this.pressed += 1
    this.pressedNow += 1
    try {
      if (this.shared === null) void this.hooks.readers.retireIdle()
      this.roomForFirstThread()
      return await taken
    } finally {
      this.pressedNow -= 1
    }
  }

  /** A marked domain with no work under way gives its seat back; with a write set open it commits that first. */
  private async takeBackSeat(domain: string): Promise<void> {
    const opening = this.entries.get(domain)
    if (opening?.state === 'opening') await opening.opening
    const entry = this.idleWriter(domain)
    if (entry === null) return
    await this.settleWriteSet(domain)
    if (this.idleWriter(domain) !== entry || !setAtRest(entry.writeSet)) return
    await this.leave(entry, 'yielded')
  }

  readable(domain: string): VerifiedDomain | null {
    return this.lifecycle.closing ? null : this.usedNow(domain)
  }

  private usedNow(domain: string): VerifiedDomain | null {
    const known = this.verified.get(domain)
    if (known === undefined) return null
    touch(this.verified, domain, known)
    return known
  }

  private isOpen(domain: string): boolean {
    const state = this.entries.get(domain)?.state
    return state === 'ready' || state === 'opening'
  }

  peekReady(domain: string): ReadyDomain | null {
    const entry = this.entries.get(domain)
    if (entry?.state !== 'ready' || this.lifecycle.closing) return null
    return this.isLeaving(domain) ? null : entry
  }

  async ensure(
    domain: string,
    create: RegistrationSpec | null,
    hold: Hold | null = null,
  ): Promise<OpenOutcome> {
    const until = this.heldNow() + this.slotWaitOf(domain)
    for (;;) {
      if (this.lifecycle.closing) return { kind: 'closing' }
      const wouldAwaitItself = hold?.held === true && this.entries.has(domain)
      if (this.isLeaving(domain) && !wouldAwaitItself) {
        if (await this.writerLeaves(domain, until - this.heldNow())) continue
        return this.lifecycle.closing ? { kind: 'closing' } : NO_SLOT
      }
      let entry = this.entries.get(domain)
      if (entry === undefined) entry = this.startOpening(domain, create, until)
      if (entry.state === 'ready') return { kind: 'ready', entry, created: null }
      if (entry.state === 'quarantined')
        return { kind: 'quarantined', diagnostic: entry.diagnostic }
      const outcome = await entry.opening
      if (outcome.kind === 'absent' && create !== null) continue
      return outcome
    }
  }

  private slotWaitOf(domain: string): number {
    const { slotWaitMs = 0, lockWaitMs } = this.config
    return isOwnerDomain(domain) && slotWaitMs > 0 ? slotWaitMs : lockWaitMs
  }

  private writerLeaves(domain: string, withinMs: number): Promise<boolean> {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), withinMs)
      void Promise.all([this.seats.gave(domain), this.line.gave(domain)]).then(() => {
        clearTimeout(timer)
        resolve(true)
      })
    })
  }

  /** Has the writer commit what its write set holds; answers the diagnostic when the set was lost. */
  async settleWriteSet(domain: string): Promise<string | null> {
    const entry = this.entries.get(domain)
    if (entry?.state !== 'ready') return null
    const { writeSet, client } = entry
    // A settle already on its way may have been sent before the last answered commit.
    if (writeSet.flight !== null && (await writeSet.flight) !== null) return WRITE_SET_LOST
    if (!writeSet.open) return null
    const leftUnsaid = (): string | null => (writeSet.open ? WRITE_SET_LOST : null)
    writeSet.flight ??= client
      .request<SettleReply>({ kind: 'settle' })
      .then(reply => (reply.kind === 'lost' ? reply.diagnostic : null), leftUnsaid)
      .finally(() => {
        writeSet.flight = null
      })
    return writeSet.flight
  }

  memoOwner(domain: string, scope: StorageScope): ReadyDomain | null {
    const entry = this.entries.get(domain)
    if (entry?.state !== 'ready' || (this.config.writeSetLingerMs ?? 0) === 0) return null
    if (!isOwnerDomain(domain)) return null
    return entry.scope.kind === 'tenant' && scopeKey(entry.scope) === scopeKey(scope) ? entry : null
  }

  /** The writer a read of the domain goes through: while its write set is open, and for the domain
   *  of one owner always, since its one connection is there and a reader would be started for it. */
  writeSetReader(domain: string): WriterClient | null {
    const entry = this.entries.get(domain)
    if (entry?.state !== 'ready') return null
    const owned = (this.config.writeSetLingerMs ?? 0) > 0 && isOwnerDomain(domain)
    return entry.writeSet.open || owned || this.exclusive(domain) ? entry.client : null
  }

  readyWriter(domain: string): WriterClient | null {
    return this.peekReady(domain)?.client ?? null
  }

  exclusive(domain: string): boolean {
    return this.config.exclusiveOwnerDomains === true && isOwnerDomain(domain)
  }

  private noteWriteSet(domain: string, writeSet: WriteSetState, note: WriteSetNote): void {
    writeSet.open = note.open
    for (const set of note.settled) this.hooks.settled(domain, set)
    if (note.lost !== undefined) this.lostWriteSet(domain)
  }

  private lostWriteSet(domain: string): void {
    this.hooks.durability.broke(domain, WRITE_SET_LOST)
    this.quarantineDomain(domain, WRITE_SET_LOST)
  }

  quarantine(entry: ReadyDomain, diagnostic: string): void {
    if (entry.writeSet.open) this.hooks.durability.broke(entry.domain, WRITE_SET_LOST)
    if (this.entries.get(entry.domain) === entry)
      this.entries.set(entry.domain, { state: 'quarantined', diagnostic })
    this.verified.delete(entry.domain)
    void entry.client.close()
  }

  quarantineDomain(domain: string, diagnostic: string): void {
    const entry = this.entries.get(domain)
    if (entry?.state === 'ready') this.quarantine(entry, diagnostic)
    else if (entry?.state !== 'opening')
      this.entries.set(domain, { state: 'quarantined', diagnostic })
    this.verified.delete(domain)
  }

  private startOpening(
    domain: string,
    create: RegistrationSpec | null,
    until: number,
  ): OpeningDomain {
    const opening = this.open(domain, create, until)
    const entry: OpeningDomain = { state: 'opening', opening }
    this.entries.set(domain, entry)
    return entry
  }

  private async open(
    domain: string,
    create: RegistrationSpec | null,
    until: number,
  ): Promise<OpenOutcome> {
    await this.departing.get(domain)
    const file = this.fileOf(domain)
    const before = await presence(file)
    const forget = (): void => void this.entries.delete(domain)
    const refused = await this.refusal(domain, before, create, until)
    if (refused !== null) {
      forget()
      return refused
    }
    let slotReserved = true
    const settleSlot = (): void => {
      if (!slotReserved) return
      slotReserved = false
      this.reserved[isOwnerDomain(domain) ? 'owner' : 'other'] -= 1
    }
    const dropSlot = (): void => {
      if (!slotReserved) return
      const owned = isOwnerDomain(domain)
      settleSlot()
      if (owned) this.seats.unseat(domain, this.heldNow())
      this.line.wake()
    }
    const claim = claimWriter(file, this.providerGeneration)
    if (claim === null) {
      dropSlot()
      forget()
      return { kind: 'failed', diagnostic: 'writer_claim_held' }
    }
    this.workerGeneration += 1
    this.writers.count(domain, 'opened')
    const leaseName = `storage/${String(this.providerGeneration)}/writer/${hex(domain)}.sqlite/${String(this.workerGeneration)}`
    let lease: object
    try {
      lease = this.leases.admit(leaseName)
    } catch {
      this.lifecycle.closing = true
      dropSlot()
      releaseWriter(claim)
      forget()
      return { kind: 'closing' }
    }
    let client: WriterClient | null = null
    const wal = { state: 'normal' as WalState }
    const writeSet: WriteSetState = { open: false, flight: null }
    let reply: OpenReply
    try {
      if (create !== null) await mkdir(dirname(file), { recursive: true })
      await this.roomForThread(domain)
      const started = new WriterClient(
        this.homeOf(domain),
        {
          file,
          domain,
          ...this.writerLimits(),
          generation: this.workerGeneration,
          exclusive: this.exclusive(domain),
        },
        () => {
          const current = this.entries.get(domain)
          if (current?.state === 'ready' && current.client === started) this.entries.delete(domain)
          if (writeSet.open) this.lostWriteSet(domain)
        },
        state => {
          const was = wal.state
          wal.state = state
          if (was === 'normal') this.hooks.readGate.pause(domain)
          else if (state === 'normal') {
            this.hooks.readGate.resume(domain)
            if (this.isLeaving(domain)) void this.takeBackSeat(domain)
          }
        },
        answered => this.hooks.durability.sent(domain, answered),
        deltas => this.hooks.statements(domain, deltas),
        note => this.noteWriteSet(domain, writeSet, note),
      )
      client = started
      claim.client = started
      const live: LiveWorker = { domain, leaseName, client: started, scope: create?.scope ?? null }
      this.workers.set(leaseName, live)
      settleSlot()
      void started.exited.then(() => {
        this.workers.delete(leaseName)
        if (isOwnerDomain(domain)) this.seats.unseat(domain, this.heldNow())
        else this.seats.wake(this.heldNow())
        releaseWriter(claim)
        this.hooks.latch.release(() => this.leases.release(lease))
        this.line.left(domain)
        this.slotFreed()
      })
      reply = await started.request<OpenReply>({ kind: 'open', create })
    } catch {
      dropSlot()
      if (client !== null) {
        const closing = client
        const gone = closing.close().finally(() => {
          if (this.departing.get(domain) === gone) this.departing.delete(domain)
        })
        this.departing.set(domain, gone)
        forget()
        await gone
      } else {
        forget()
        releaseWriter(claim)
        this.leases.release(lease)
      }
      return { kind: 'failed', diagnostic: 'worker_unavailable' }
    }
    return this.settleOpen({ domain, before, create, client, reply, leaseName, wal, writeSet })
  }

  private async refusal(
    domain: string,
    before: Presence,
    create: RegistrationSpec | null,
    until: number,
  ): Promise<OpenOutcome | null> {
    if (before.kind === 'unknown') return { kind: 'failed', diagnostic: 'domain_presence_unknown' }
    if (before.kind === 'missing' && create === null) return { kind: 'absent' }
    if (this.lifecycle.closing) return { kind: 'closing' }
    if (await this.takeSlot(domain, until)) return null
    return this.lifecycle.closing ? { kind: 'closing' } : NO_SLOT
  }

  private async openedBroken(
    domain: string,
    client: WriterClient | null,
    diagnostic: string,
  ): Promise<OpenOutcome> {
    await client?.close()
    this.verified.delete(domain)
    this.entries.set(domain, { state: 'quarantined', diagnostic })
    return { kind: 'quarantined', diagnostic }
  }

  private readied(
    opened: Opened,
    client: WriterClient,
    reply: OpenReply & { kind: 'ready' },
  ): OpenOutcome {
    const { domain, leaseName, wal, writeSet } = opened
    const { scope, singletons, identity: file } = reply
    this.hooks.durability.scoped(domain, scope)
    const entry: ReadyDomain = {
      state: 'ready',
      domain,
      client,
      scope,
      singletons,
      leaseName,
      wal,
      writeSet,
      file,
      since: this.heldNow(),
    }
    const live = this.workers.get(leaseName)
    if (live !== undefined) live.scope = scope
    this.entries.set(domain, entry)
    touch(this.verified, domain, this.verified.get(domain) ?? { domain, scope })
    letGoOfOldest(
      this.verified,
      this.retained,
      known => this.isOpen(known) || this.hooks.readers.readsPending(known),
    )
    if (!this.holds.has(domain)) this.restUntilIdle(domain)
    return { kind: 'ready', entry, created: reply.created ? opened.create : null }
  }

  private async settleOpen(opened: Opened): Promise<OpenOutcome> {
    const { domain, before, client, reply } = opened
    const broken = this.hooks.durability.brokenOf(domain)
    if (broken !== null) return this.openedBroken(domain, client, broken)
    if (reply.kind === 'ready' && client !== null) return this.readied(opened, client, reply)
    if (reply.kind === 'quarantined') return this.openedBroken(domain, client, reply.diagnostic)
    if (client !== null) {
      const gone = (
        seenMissing(before) && reply.kind === 'create_failed'
          ? this.discardCreated(before, client, reply.identity)
          : Promise.resolve()
      )
        .then(() => client.close())
        .finally(() => {
          if (this.departing.get(domain) === gone) this.departing.delete(domain)
        })
      this.departing.set(domain, gone)
      this.entries.delete(domain)
      await gone
    } else {
      this.entries.delete(domain)
    }
    return notOpened(reply)
  }

  private writerLimits() {
    const { config } = this
    return {
      lockWaitMs: config.lockWaitMs,
      walAutocheckpointPages: config.walAutocheckpointPages,
      journalSizeLimitBytes: config.journalSizeLimitBytes,
      maxResponseBytes: config.maxResponseBytes,
      maxOperationResponseBytes: config.maxOperationResponseBytes,
      maxDiagnosticBytes: config.maxDiagnosticBytes,
      checkpointIntervalMs: config.checkpointIntervalMs,
      checkpointWalBytes: config.checkpointWalBytes,
      walReadPauseBytes: config.walReadPauseBytes,
      walWriteStopBytes: config.walWriteStopBytes,
      groupMaxOperations: config.groupMaxOperations,
      groupCollectMs: config.groupCollectMs,
      groupMaxInputBytes: config.groupMaxInputBytes,
      groupMaxResponseReservationBytes: config.groupMaxResponseReservationBytes,
      groupMaxExecutionSliceMs: config.groupMaxExecutionSliceMs,
      writeSetLingerMs: config.writeSetLingerMs ?? 0,
      statementReadings: config.statementReadings === true,
    }
  }

  private async discardCreated(
    { file }: SeenMissing,
    client: WriterClient | null,
    identity: Readonly<{ dev: number; ino: number }> | undefined,
  ): Promise<void> {
    if (client === null || identity === undefined) return
    try {
      const now = await stat(file)
      if (Number(now.dev) !== identity.dev || Number(now.ino) !== identity.ino) return
    } catch {
      return
    }
    for (const suffix of ['', '-wal', '-shm', '-journal'])
      await rm(`${file}${suffix}`, { force: true }).catch(() => undefined)
  }

  async closeAll(): Promise<void> {
    this.seats.close()
    this.line.close()
    for (const timer of this.resting.values()) clearTimeout(timer)
    this.resting.clear()
    const closing: Promise<void>[] = []
    for (const entry of Array.from(this.entries.values())) {
      if (entry.state === 'opening')
        closing.push(
          entry.opening.then(async outcome => {
            if (outcome.kind === 'ready') await outcome.entry.client.close()
          }),
        )
      else if (entry.state === 'ready') closing.push(entry.client.close())
    }
    await Promise.all(closing)
    await Promise.all([...this.workers.values()].map(worker => worker.client.exited))
    await this.shared?.threads.close()
  }

  residualWorkers(): readonly (LiveWorker & { scope: StorageScope })[] {
    return [...this.workers.values()].filter(
      (worker): worker is LiveWorker & { scope: StorageScope } => worker.scope !== null,
    )
  }
}
