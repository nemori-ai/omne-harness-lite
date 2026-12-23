import { request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { socketOf } from './daemon-supervision.ts'
import { UNIT_PAUSE, UNIT_RETURN } from './local/operator-defaults.ts'
import {
  addressOf,
  LAB_SLOT_HEADER,
  OWNER_GONE_HEADER,
  pauseHeaderOf,
  routeKeyOf,
  tenantCallOf,
  UNIT_PAUSED_HEADER,
  type RouteDeclaration,
} from './route-request.ts'
import { RouteTable, type SlotStatus } from './route-table.ts'
import type { S0Record } from './run.ts'
import { UnitInterruptions, type DoorAnswer, type UnitPause } from './unit-interruptions.ts'
import type { ChildName } from './workers.ts'

export const DEFAULT_ROUTE_BYTES = 1 << 20

export type FrontOptions = Readonly<{
  stateRoot: string
  slots: readonly ChildName[]
  live: (slot: number) => boolean
  write: (record: S0Record) => void
  stderr: (line: string) => void
  adopt?: (slot: number, unit: string, pause: UnitPause | undefined) => void
  pauseAfter?: number
  returning?: Readonly<{ everyMs: number; withinMs: number }>
  named?: boolean
  status?: (slot: number) => SlotStatus
  start?: (slot: number) => Promise<boolean>
  busyAt?: number
}>

type Waited = Readonly<{ until: Promise<boolean> }>

const slotOfOwner = (owner: string): number | undefined => {
  const named = /^worker-(\d+)$/.exec(owner)
  return named === null ? undefined : Number(named[1])
}

type Tried = Readonly<{ tries: number; waited: number }>

type Relay = Readonly<{
  incoming: IncomingMessage
  outgoing: ServerResponse
  body: Buffer
  unit: string | undefined
  tenant: string | undefined
  ownerGone?: true
  pause?: UnitPause
  stop: (status: number) => void
}>

function routeOf(entry: unknown): RouteDeclaration | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined
  const field = Reflect.get(entry, 'field')
  if (typeof field !== 'string') return undefined
  const address = `${String(Reflect.get(entry, 'address'))}`
  const tenantField = Reflect.get(entry, 'tenantField')
  return typeof tenantField === 'string' ? { address, field, tenantField } : { address, field }
}

const routesOf = (entries: readonly unknown[]): RouteDeclaration[] =>
  entries.flatMap(entry => routeOf(entry) ?? [])

/** The daemon's front door: routes every request to the worker that serves its unit, and relays bytes. */
export class Front {
  readonly #options: FrontOptions
  readonly #table: RouteTable
  readonly #declared = new Map<number, readonly RouteDeclaration[]>()
  readonly #starting = new Map<number, ReadonlySet<string>>()
  readonly #owners = new Map<string, number>()
  readonly #hints = new Map<string, number>()
  readonly #statements = new Map<number, readonly string[] | 'too-many'>()
  readonly #judged = new Set<number>()
  readonly #units: UnitInterruptions
  #bytes = DEFAULT_ROUTE_BYTES
  #turn = 0

  constructor(options: FrontOptions) {
    this.#options = options
    this.#table = new RouteTable(options.slots.map(slot => slot.slot as number))
    this.#units = new UnitInterruptions({
      limit: options.pauseAfter ?? UNIT_PAUSE.after,
      write: record => options.write(record as S0Record),
      stderr: options.stderr,
    })
  }

  announced(from: ChildName, message: Readonly<Record<string, unknown>>): void {
    if (from.role !== 'worker' || from.slot === undefined) return
    if (message['announce'] === 'unheld') return this.#unheld(message['units'], message['owners'])
    if (message['announce'] === 'released') return this.#released(from.slot, message['units'])
    if (message['announce'] === 'wanted') return this.#wanted(message['owners'])
    if (message['announce'] !== 'routes' || !Array.isArray(message['routes'])) return
    this.#declared.set(from.slot, routesOf(message['routes']))
    const starts: unknown = message['starts']
    const named = Array.isArray(starts) ? starts.filter(each => typeof each === 'string') : []
    this.#starting.set(from.slot, new Set(named))
    const owner = message['owner']
    if (typeof owner === 'string' && owner !== '') this.#owners.set(owner, from.slot)
    const bytes = message['maxBytes']
    if (typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes > 0)
      this.#bytes = Math.max(this.#bytes, bytes)
  }

  beat(slot: number, pong: unknown): void {
    const working: unknown = Reflect.get(Object(pong), 'working')
    if (Reflect.get(Object(pong), 'more') === true)
      return void this.#statements.set(slot, 'too-many')
    if (!Array.isArray(working)) return
    const said = working.filter(each => typeof each === 'string')
    this.#statements.set(slot, said)
    this.#units.heard(said, unit => this.#table.of(unit)?.slot === slot)
  }

  judged(slot: number): void {
    this.#judged.add(slot)
  }

  fell(
    slot: number,
    end: Readonly<{ pid: number; code: number | null; signal: string | null }>,
    traced?: Readonly<{ unit: string; error: string }>,
  ): void {
    const said = this.#statements.get(slot)
    this.#units.fell(said === undefined || said === 'too-many' ? [] : said, {
      slot,
      ...end,
      traced: traced ?? null,
      judged: this.#judged.has(slot),
    })
    this.#statements.delete(slot)
    this.#judged.delete(slot)
    this.#table.fell(slot)
    this.#declared.delete(slot)
    for (const [owner, each] of this.#owners) if (each === slot) this.#owners.delete(owner)
  }

  /** A worker saw pending work of units it does not hold: one the table does not know gets a holder. */
  #unheld(units: unknown, owners?: unknown): void {
    if (!Array.isArray(units)) return
    const kept = (typeof owners === 'object' && owners !== null ? owners : {}) as Record<
      string,
      unknown
    >
    for (const unit of units) {
      if (typeof unit !== 'string' || this.#table.of(unit) !== undefined) continue
      const owner = kept[unit]
      const home = typeof owner === 'string' ? this.#slotOfOwner(owner) : undefined
      if (home !== undefined && this.#unstarted(home)) this.#table.belongs(unit, home)
      this.#orphans.add(unit)
    }
    this.reassign()
  }

  #wanted(owners: unknown): void {
    if (!Array.isArray(owners)) return
    for (const owner of owners) {
      const slot = typeof owner === 'string' ? slotOfOwner(owner) : undefined
      if (slot !== undefined && this.#status(slot) === 'cold') void this.#start(slot)
    }
  }

  #released(slot: number, units: unknown): void {
    if (!Array.isArray(units)) return
    for (const unit of units) if (typeof unit === 'string') this.#table.released(slot, unit)
  }

  heldBy(unit: string, owner: string): void {
    const slot = this.#slotOfOwner(owner)
    if (slot === undefined) return this.#askAgain(unit)
    if (this.#unstarted(slot)) {
      this.#table.belongs(unit, slot)
      this.#orphans.add(unit)
      return this.reassign()
    }
    if (this.#table.of(unit)?.slot === slot) return
    const moved = this.#table.redirect(unit, slot)
    if (moved === undefined) return
    this.#options.write({ kind: 'route', unit, ...moved })
    this.#adopt(moved.slot, unit)
  }

  #askAgain(unit: string): void {
    const asked = this.#table.of(unit)
    if (asked === undefined) return
    this.#table.belongs(unit, asked.slot)
    this.#orphans.add(unit)
  }

  #adopt(slot: number, unit: string): void {
    this.#units.handed(unit)
    this.#options.adopt?.(slot, unit, this.#units.pauseOf(unit))
  }

  /** Gives every unit a worker reported pending and unheld to a live worker, which takes its work up again:
   *  a unit whose worker fell goes back to that slot and waits; a unit with nothing pending is not brought back. */
  reassign(): void {
    for (const unit of this.#orphans) {
      if (this.#units.isolated(unit) || this.#table.of(unit) !== undefined) {
        this.#orphans.delete(unit)
        continue
      }
      const placed = this.#table.place(unit, this.#status, this.#busyAt)
      if (placed.kind === 'start' || placed.kind === 'coming')
        void this.#start(placed.slot).then(up => {
          // A refusal is final: the daemon is stopping, or the slot fell and its restart reassigns.
          if (up) this.reassign()
        })
      if (placed.kind !== 'sent') continue
      const { assignment } = placed
      this.#orphans.delete(unit)
      this.#options.write({ kind: 'route', unit, slot: assignment.slot, epoch: assignment.epoch })
      this.#adopt(assignment.slot, unit)
    }
  }

  serve(daemon: Server): void {
    daemon.on('request', (incoming, outgoing) => {
      const chunks: Buffer[] = []
      let size = 0
      let closed = false
      const stop = (status: number): void => {
        if (closed) return
        closed = true
        if (!outgoing.headersSent) outgoing.writeHead(status, { connection: 'close' })
        outgoing.end()
      }
      let tooLarge = false
      incoming.on('data', (chunk: Buffer) => {
        if (closed || tooLarge) return
        size += chunk.length
        if (size > this.#bytes) {
          tooLarge = true
          chunks.length = 0
        } else chunks.push(chunk)
      })
      incoming.on('aborted', () => {
        closed = true
      })
      incoming.once('end', () => {
        if (closed) return
        if (tooLarge) return stop(413)
        this.#relay(incoming, outgoing, Buffer.concat(chunks), stop)
      })
    })
  }

  #relay(
    incoming: IncomingMessage,
    outgoing: ServerResponse,
    body: Buffer,
    stop: (status: number) => void,
  ): void {
    const unit = this.#unitOf(incoming, body)
    const route = { unit, starts: this.#starts(incoming.url ?? '/') }
    const tenant = tenantCallOf(route, incoming.headers, body)
    this.#forward({ incoming, outgoing, body, unit, tenant, stop }, 0)
  }

  /** Forwards once; a worker that says the unit is another worker's costs one more try, a unit whose worker is gone waits for it. */
  #forward(relay: Relay, tries: number, waited = 0): void {
    const { incoming, unit, tenant, stop } = relay
    const named = tries === 0 ? this.#named(incoming) : undefined
    if (named === 'nowhere') return stop(503)
    const isRetry = addressOf(incoming.url ?? '/')?.endsWith('/retry-run') === true
    if (unit !== undefined && !isRetry) {
      const door = this.#units.answer(unit, 'read')
      if (door.kind === 'isolated') return this.#isolated(relay.outgoing, door)
    }
    const slot = named ?? this.#choose(unit, tenant)
    if (slot === 'returning') return this.#awaitReturn(relay, tries, waited)
    if (typeof slot === 'object') return this.#awaitStart(relay, slot, tries, waited)
    if (slot === undefined) {
      this.#options.stderr('daemon: no worker takes this request')
      return stop(503)
    }
    const door = this.#door(unit, incoming.url ?? '/')
    if (door.kind === 'isolated') return this.#isolated(relay.outgoing, door)
    const paused = door.pause === undefined ? relay : { ...relay, pause: door.pause }
    this.#send(paused, slot, { tries, waited })
  }

  #door(unit: string | undefined, url: string): DoorAnswer {
    if (unit === undefined) return { kind: 'forward' }
    return this.#units.answer(
      unit,
      addressOf(url)?.endsWith('/retry-run') === true ? 'retry' : 'read',
    )
  }

  #named(incoming: IncomingMessage): number | Waited | 'nowhere' | undefined {
    if (this.#options.named !== true) return undefined
    const said = incoming.headers[LAB_SLOT_HEADER]
    if (said === undefined) return undefined
    const slot = Number(said)
    if (!this.#table.slots().includes(slot)) return 'nowhere'
    if (this.#options.live(slot)) return slot
    const at = this.#status(slot)
    return at === 'cold' || at === 'starting' ? { until: this.#start(slot) } : 'nowhere'
  }

  readonly #status = (slot: number): SlotStatus =>
    this.#options.status?.(slot) ?? (this.#options.live(slot) ? 'up' : 'down')

  get #busyAt(): number {
    return this.#options.busyAt ?? Infinity
  }

  #start(slot: number): Promise<boolean> {
    return this.#options.start?.(slot) ?? Promise.resolve(false)
  }

  #awaitStart(relay: Relay, waited: Waited, tries: number, already: number): void {
    let gone = false
    relay.outgoing.once('close', () => {
      gone = true
    })
    void waited.until.then(up => {
      if (gone) return
      if (!up) return relay.stop(503)
      this.#forward(relay, tries, already)
    })
  }

  #isolated(outgoing: ServerResponse, door: Extract<DoorAnswer, { kind: 'isolated' }>): void {
    this.#options.stderr('daemon: the unit is isolated; no worker is given it')
    const payload = JSON.stringify({
      outcome: 'isolated',
      interruptions: door.interruptions,
      last: door.last,
      run: 'unknown',
      reason:
        'no process can open this unit now: its work was cut off again while its holder wrote the outcome; the outcome of its open run is not known',
    })
    if (!outgoing.headersSent)
      outgoing.writeHead(503, {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(payload)),
        connection: 'close',
      })
    outgoing.end(payload)
  }

  #awaitReturn(relay: Relay, tries: number, waited: number): void {
    const { everyMs, withinMs } = this.#options.returning ?? UNIT_RETURN
    if (waited >= withinMs) return relay.stop(503)
    const again = setTimeout(() => this.#forward(relay, tries, waited + everyMs), everyMs)
    relay.outgoing.once('close', () => clearTimeout(again))
  }

  #unstarted(slot: number): boolean {
    const at = this.#status(slot)
    return at === 'cold' || at === 'starting'
  }

  #slotOfOwner(owner: string): number | undefined {
    const named = slotOfOwner(owner)
    const unstarted = named !== undefined && this.#unstarted(named)
    return this.#owners.get(owner) ?? (unstarted ? named : undefined)
  }

  #sentOn(relay: Relay, said: Readonly<{ slot: number; owner: string }>, at: Tried): boolean {
    const ownerSlot = this.#slotOfOwner(said.owner)
    const runs = ownerSlot !== undefined && this.#options.live(ownerSlot)
    if (relay.tenant !== undefined && runs) this.#hints.set(relay.tenant, ownerSlot)
    if (at.tries >= 2) return false
    this.#options.stderr(
      `daemon: the unit is not on slot ${String(said.slot)} but on ${said.owner}`,
    )
    if (relay.tenant === undefined) {
      this.#heldElsewhere(relay.unit, said.owner)
      this.#forward(relay, at.tries + 1)
    } else if (runs) this.#forward(relay, at.tries + 1, at.waited)
    else if (relay.ownerGone === true) this.#awaitReturn(relay, at.tries, at.waited)
    else this.#forward({ ...relay, ownerGone: true }, at.tries, at.waited)
    return true
  }

  #answered(relay: Relay, slot: number, at: Tried, answer: IncomingMessage): void {
    const owner = answer.headers['x-omne-unit-owner']
    const status = answer.statusCode ?? 502
    const elsewhere = status === 409 && typeof owner === 'string'
    if (elsewhere && this.#sentOn(relay, { slot, owner }, at)) return void answer.resume()
    const served = status >= 200 && status < 300
    if (served && relay.tenant !== undefined) this.#hints.set(relay.tenant, slot)
    relay.outgoing.writeHead(status, answer.headers)
    answer.pipe(relay.outgoing)
    answer.once('end', () => relay.outgoing.end())
    const broken = (): void => {
      if (!answer.complete && !relay.outgoing.destroyed) relay.outgoing.destroy()
    }
    answer.once('aborted', broken)
    answer.once('error', broken)
    answer.once('close', broken)
  }

  #send(relay: Relay, slot: number, at: Tried): void {
    const { incoming, outgoing, body } = relay
    const socketPath = socketOf(this.#options.stateRoot, { role: 'worker', slot })
    const {
      'transfer-encoding': _chunked,
      [OWNER_GONE_HEADER]: _claimed,
      [LAB_SLOT_HEADER]: _named,
      [UNIT_PAUSED_HEADER]: _paused,
      ...kept
    } = incoming.headers
    const gone = relay.ownerGone === true ? { ...kept, [OWNER_GONE_HEADER]: '1' } : kept
    const headers =
      relay.pause === undefined
        ? gone
        : { ...gone, [UNIT_PAUSED_HEADER]: pauseHeaderOf(relay.pause) }
    const forwarded = request(
      {
        socketPath,
        path: incoming.url ?? '/',
        method: incoming.method ?? 'GET',
        headers: { ...headers, 'content-length': String(body.length) },
      },
      answer => this.#answered(relay, slot, at, answer),
    )
    outgoing.once('close', () => {
      if (!outgoing.writableFinished) forwarded.destroy()
    })
    forwarded.once('error', () => {
      if (outgoing.destroyed) return
      this.#options.stderr('daemon: the worker did not answer')
      if (outgoing.headersSent) return void outgoing.destroy()
      outgoing.writeHead(502)
      outgoing.end()
    })
    forwarded.end(body)
  }

  /** The worker asked says the unit is another worker's: the table follows a live owner, waits for one that fell. */
  #heldElsewhere(unit: string | undefined, owner: string): void {
    if (unit === undefined) return
    const ownerSlot = this.#slotOfOwner(owner)
    if (ownerSlot === undefined) return this.#table.refused(unit, this.#table.of(unit)?.epoch ?? 0)
    if (!this.#options.live(ownerSlot)) return this.#table.belongs(unit, ownerSlot)
    const moved = this.#table.redirect(unit, ownerSlot)
    if (moved !== undefined) this.#options.write({ kind: 'route', unit, ...moved })
  }

  readonly #orphans = new Set<string>()

  #unitOf(incoming: IncomingMessage, body: Buffer): string | undefined {
    const address = addressOf(incoming.url ?? '/')
    const declaration = address === undefined ? undefined : this.#merged().get(address)
    return declaration === undefined ? undefined : routeKeyOf(declaration, incoming.headers, body)
  }

  #choose(
    unit: string | undefined,
    tenant: string | undefined,
  ): number | Waited | 'returning' | undefined {
    if (unit !== undefined) return this.#slotOf(unit)
    const running = this.#table.slots().filter(slot => this.#options.live(slot))
    if (running.length === 0) return undefined
    const hinted = tenant === undefined ? undefined : this.#hints.get(tenant)
    if (hinted !== undefined && running.includes(hinted)) return hinted
    this.#turn += 1
    return running[this.#turn % running.length]
  }

  #slotOf(unit: string): number | Waited | 'returning' | undefined {
    const before = this.#table.of(unit)
    if (before !== undefined && !this.#options.live(before.slot)) this.#table.fell(before.slot)
    const placed = this.#table.place(unit, this.#status, this.#busyAt)
    if (placed.kind === 'start' || placed.kind === 'coming')
      return { until: this.#start(placed.slot) }
    if (placed.kind === 'wait') return 'returning'
    if (placed.kind === 'none') return undefined
    const { assignment } = placed
    if (before?.epoch !== assignment.epoch) this.#units.handed(unit)
    if (before === undefined)
      this.#options.write({ kind: 'route', unit, slot: assignment.slot, epoch: assignment.epoch })
    return assignment.slot
  }

  #starts(url: string): boolean {
    const address = addressOf(url)
    if (address === undefined) return false
    for (const starting of this.#starting.values()) if (starting.has(address)) return true
    return false
  }

  #merged(): Map<string, RouteDeclaration> {
    const merged = new Map<string, RouteDeclaration>()
    for (const routes of this.#declared.values())
      for (const route of routes) merged.set(route.address, route)
    return merged
  }
}
