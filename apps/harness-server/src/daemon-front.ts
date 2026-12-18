import { request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { socketOf } from './daemon-supervision.ts'
import { Suspects } from './fall-suspects.ts'
import { UNIT_POISON, UNIT_RETURN } from './local/operator-defaults.ts'
import {
  addressOf,
  LAB_SLOT_HEADER,
  OWNER_GONE_HEADER,
  routeKeyOf,
  tenantCallOf,
  type RouteDeclaration,
} from './route-request.ts'
import { RouteTable, type SlotStatus } from './route-table.ts'
import type { S0Record } from './run.ts'
import type { ChildName } from './workers.ts'

export const DEFAULT_ROUTE_BYTES = 1 << 20

export type FrontOptions = Readonly<{
  stateRoot: string
  slots: readonly ChildName[]
  live: (slot: number) => boolean
  write: (record: S0Record) => void
  stderr: (line: string) => void
  adopt?: (slot: number, unit: string) => void
  poison?: Readonly<{ max: number; withinMs: number }>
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
  #bytes = DEFAULT_ROUTE_BYTES
  #turn = 0

  constructor(options: FrontOptions) {
    this.#options = options
    this.#table = new RouteTable(options.slots.map(slot => slot.slot as number))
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
    this.#suspects.beat(slot, pong)
  }

  fell(slot: number, traced?: string): void {
    const slotUnits = [...this.#table.unitsOn(slot), ...(this.#gone.get(slot) ?? [])]
    this.#gone.delete(slot)
    const blamed = this.#suspects.fell(slot, { traced, slotUnits })
    for (const unit of blamed) this.#noteFall(unit)
    this.#table.fell(slot)
    this.#part(
      slot,
      blamed.filter(unit => !this.#poisoned.has(unit)),
    )
    this.#declared.delete(slot)
    for (const [owner, each] of this.#owners) if (each === slot) this.#owners.delete(owner)
  }

  #part(slot: number, blamed: readonly string[]): void {
    const others = this.#table
      .slots()
      .filter(each => each !== slot && this.#options.live(each))
      .sort((left, right) => this.#table.unitsOf(left) - this.#table.unitsOf(right))
    const ring = [slot, ...others]
    for (const [at, unit] of [...blamed].sort().entries()) {
      const to = ring[at % ring.length] as number
      if (to === slot) continue
      this.#table.belongs(unit, to)
      this.#orphans.add(unit)
    }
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
    this.#suspects.given(slot, unit)
    this.#options.adopt?.(slot, unit)
  }

  #seenGone(slot: number): void {
    this.#gone.set(slot, [...(this.#gone.get(slot) ?? []), ...this.#table.unitsOn(slot)])
    this.#table.fell(slot)
  }

  /** Gives every unit a worker reported pending and unheld to a live worker, which takes its work up again:
   *  a unit whose worker fell goes back to that slot and waits; a unit with nothing pending is not brought back. */
  reassign(): void {
    for (const unit of this.#orphans) {
      if (this.#poisoned.has(unit) || this.#table.of(unit) !== undefined) {
        this.#orphans.delete(unit)
        continue
      }
      const placed = this.#table.place(unit, this.#status, this.#busyAt)
      if (placed.kind === 'start' || placed.kind === 'coming')
        void this.#start(placed.slot).then(() => this.reassign())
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
    const slot = named ?? this.#choose(unit, incoming.url ?? '/', tenant)
    if (slot === 'poisoned') return this.#paused(relay.outgoing)
    if (slot === 'returning') return this.#awaitReturn(relay, tries, waited)
    if (typeof slot === 'object') return this.#awaitStart(relay, slot, tries, waited)
    if (slot === undefined) {
      this.#options.stderr('daemon: no worker takes this request')
      return stop(503)
    }
    this.#send(relay, slot, { tries, waited })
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

  #paused(outgoing: ServerResponse): void {
    this.#options.stderr('daemon: the unit is paused after its holders fell too often')
    const payload = JSON.stringify({
      outcome: 'paused',
      reason: 'the unit stopped its workers too many times; retry-run resumes it',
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

  /** A slot that has not run since the daemon started: cold, or on its way up for the first time. */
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
  }

  #send(relay: Relay, slot: number, at: Tried): void {
    const { incoming, outgoing, body } = relay
    this.#suspects.given(slot, relay.unit)
    const socketPath = socketOf(this.#options.stateRoot, { role: 'worker', slot })
    const {
      'transfer-encoding': _chunked,
      [OWNER_GONE_HEADER]: _claimed,
      [LAB_SLOT_HEADER]: _named,
      ...kept
    } = incoming.headers
    const headers = relay.ownerGone === true ? { ...kept, [OWNER_GONE_HEADER]: '1' } : kept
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
      if (!outgoing.headersSent) outgoing.writeHead(502)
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
  readonly #poison = new Map<string, number[]>()
  readonly #poisoned = new Set<string>()
  readonly #suspects = new Suspects()
  readonly #gone = new Map<number, readonly string[]>()

  #noteFall(unit: string): void {
    if (this.#poisoned.has(unit)) return
    const { max, withinMs } = this.#options.poison ?? UNIT_POISON
    const now = /* wall-clock: observation-time -- falls over the poison window */ Date.now()
    const kept = (this.#poison.get(unit) ?? []).filter(at => at > now - withinMs)
    kept.push(now)
    if (kept.length < max) {
      this.#poison.set(unit, kept)
      return
    }
    this.#poison.delete(unit)
    this.#poisoned.add(unit)
    this.#options.write({ kind: 'unit-poisoned', unit, falls: kept.length, withinMs })
  }

  #unitOf(incoming: IncomingMessage, body: Buffer): string | undefined {
    const address = addressOf(incoming.url ?? '/')
    const declaration = address === undefined ? undefined : this.#merged().get(address)
    return declaration === undefined ? undefined : routeKeyOf(declaration, incoming.headers, body)
  }

  #choose(
    unit: string | undefined,
    url: string,
    tenant: string | undefined,
  ): number | Waited | 'poisoned' | 'returning' | undefined {
    if (unit !== undefined)
      return this.#slotOf(unit, addressOf(url)?.endsWith('/retry-run') === true)
    const running = this.#table.slots().filter(slot => this.#options.live(slot))
    if (running.length === 0) return undefined
    const hinted = tenant === undefined ? undefined : this.#hints.get(tenant)
    if (hinted !== undefined && running.includes(hinted)) return hinted
    this.#turn += 1
    return running[this.#turn % running.length]
  }

  #slotOf(unit: string, retry: boolean): number | Waited | 'poisoned' | 'returning' | undefined {
    if (this.#poisoned.has(unit)) {
      if (!retry) return 'poisoned'
      this.#poisoned.delete(unit)
    }
    const before = this.#table.of(unit)
    if (before !== undefined && !this.#options.live(before.slot)) this.#seenGone(before.slot)
    const placed = this.#table.place(unit, this.#status, this.#busyAt)
    if (placed.kind === 'start' || placed.kind === 'coming')
      return { until: this.#start(placed.slot) }
    if (placed.kind === 'wait') return 'returning'
    if (placed.kind === 'none') return undefined
    const { assignment } = placed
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
