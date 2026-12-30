import { lookup } from 'node:dns/promises'
import { connect, isIP, type Socket } from 'node:net'
import type {
  Destination,
  DestinationKey,
  ReachAnswer,
} from '@omne-harness/execution-environment-contract'
import { reachOf, type Reach } from './address.ts'
import { createBook, type Told, type WriteRecord } from './book.ts'
import {
  reachStep,
  reachTableOf,
  type ConnectionId,
  type HolderId,
  type ReachEffect,
  type ReachEvent,
  type ReachTable,
} from './reach-table.ts'
import type { Upstream } from './upstream.ts'

type Open = Extract<ReachAnswer, { kind: 'open' }>
type Shut = Extract<ReachAnswer, { kind: 'shut' }>
type Address = Readonly<{ address: string; family: number }>

export type DoorLimits = Readonly<{
  /** How long one connection waits for an answer. */
  holdMs: number
  /** At once, those that wait counted in. */
  connections: number
}>

/** What a door needs of the world. */
export type DoorWorld = Readonly<{
  ask(holder: HolderId, to: DestinationKey): void
  letGo(holder: HolderId, to: DestinationKey): void
  write: WriteRecord
  upstream?: Upstream
  resolve?: (host: string) => Promise<readonly Address[]>
  reachOf?: (address: string) => Reach
}>

export type Way =
  | Readonly<{ kind: 'through'; up: Socket }>
  | Readonly<{ kind: 'refused' | 'failed' } & Told>
  /** The client went away meanwhile. */
  | Readonly<{ kind: 'gone' }>

const CONNECT_MS = 30_000
const TO_HERE: Told = {
  why: 'this is a port of this machine, and the way out does not lead back in',
  next: 'name this port when starting the command, without a terminal',
}
const TOO_MANY: Told = { why: 'too many connections are open at once' }
const NOT_WRITTEN: Told = { why: 'the record of connections could not be written' }
const isLocal = ({ host }: Destination) => host === 'localhost'
const bare = (host: string) => host.replace(/^\[|\]$/gu, '')

const leadsTo = (reach: Exclude<Reach, 'public'>, to: Destination): Told =>
  reach === 'here'
    ? {
        why: `${to.host} leads to this machine itself`,
        next: 'name that port of this machine when starting the command',
      }
    : {
        why: `${to.host} leads into a private network, and it was let through for public addresses alone`,
        next: 'the person can let this destination through in the settings',
      }

/** One sandbox's way out: who may pass is up to its table, what passes is written down first. */
export function createDoor(
  start: Readonly<{
    holder: HolderId | null
    opened: readonly (readonly [DestinationKey, Open])[]
  }>,
  limits: DoorLimits,
  world: DoorWorld,
) {
  let table: ReachTable = reachTableOf(start.holder, start.opened)
  let isShut = false
  let serial = 0
  let underWay = 0
  const waiting = new Map<ConnectionId, (by: Open | Shut) => void>()
  const running = new Set<Socket>()
  const book = createBook(world.write, () => table.holder)
  const resolve = world.resolve ?? (host => lookup(host, { all: true }))
  const placed = world.reachOf ?? reachOf

  const carryOut = (effect: ReachEffect) => {
    if (effect.kind === 'ask') world.ask(effect.for, effect.to)
    else if (effect.kind === 'let-go') world.letGo(effect.for, effect.to)
    else {
      const answer = waiting.get(effect.connection)
      waiting.delete(effect.connection)
      answer?.(effect.by)
    }
  }
  const happen = (event: ReachEvent) => {
    const [next, effects] = reachStep(table, event)
    table = next
    effects.forEach(carryOut)
  }

  /** Undefined: the client hung up before it was decided. */
  function decided(client: Socket, to: DestinationKey): Promise<Open | Shut | undefined> {
    const connection = String((serial += 1))
    return new Promise(settle => {
      const hungUp = () => {
        waiting.delete(connection)
        clearTimeout(timer)
        happen({ kind: 'hung-up', connection })
        settle(undefined)
      }
      const timer = setTimeout(() => happen({ kind: 'waited-out', connection }), limits.holdMs)
      waiting.set(connection, by => {
        clearTimeout(timer)
        client.off('close', hungUp)
        settle(by)
      })
      client.once('close', hungUp)
      happen({ kind: 'connect', connection, to })
    })
  }

  /** The addresses it may go to; null leaves the name to the proxy above this one. */
  async function addressesOf(
    to: Destination,
    by: Open,
  ): Promise<readonly Address[] | null | Readonly<{ kind: 'refused' | 'failed' } & Told>> {
    const host = bare(to.host)
    const literal = isIP(host)
    if (literal === 0 && world.upstream?.takes(to) === true) return null
    const all =
      literal === 0 ? await resolve(host).catch(() => []) : [{ address: host, family: literal }]
    if (all.length === 0) return { kind: 'failed', why: 'there is no machine of this name' }
    const allowed = by.only === 'public' ? ['public'] : ['public', 'private']
    const good = all.filter(({ address }) => allowed.includes(placed(address)))
    if (good.length > 0) return good
    const isPrivate = all.some(({ address }) => placed(address) === 'private')
    return { kind: 'refused', ...leadsTo(isPrivate ? 'private' : 'here', to) }
  }

  function dial(to: Destination, addresses: readonly Address[] | null): Promise<Socket> {
    if (addresses === null || world.upstream?.takes(to) === true)
      return world.upstream!.connect(to, CONNECT_MS)
    return new Promise((settle, fail) => {
      const up = connect({
        host: bare(to.host),
        port: to.port,
        allowHalfOpen: true,
        noDelay: true,
        // Goes to the addresses looked at above, and to no other the name may have by now.
        lookup: (_host, options, answer) =>
          options.all === true
            ? answer(
                null,
                addresses.map(each => ({ ...each })),
              )
            : answer(null, addresses[0]!.address, addresses[0]!.family),
      })
      const timer = setTimeout(() => up.destroy(new Error('it did not answer in time')), CONNECT_MS)
      up.once('error', fail)
      up.once('close', () => clearTimeout(timer))
      up.once('connect', () => {
        clearTimeout(timer)
        up.off('error', fail)
        settle(up)
      })
    })
  }

  async function passage(client: Socket, to: Destination): Promise<Way> {
    const refused = (told: Told): Way => {
      book.refuse(to.key, told)
      return { ...told, kind: 'refused' }
    }
    const isGone = () => client.destroyed || isShut
    if (isGone()) return { kind: 'gone' }
    if (isLocal(to)) return refused(TO_HERE)
    if (underWay > limits.connections) return refused(TOO_MANY)
    const by = await decided(client, to.key)
    if (by === undefined || isGone()) return { kind: 'gone' }
    if (by.kind === 'shut') return refused(by)
    const addresses = await addressesOf(to, by)
    if (addresses !== null && 'kind' in addresses && addresses.kind === 'refused')
      return refused(addresses)
    if (isGone()) return { kind: 'gone' }
    const line = await book.opening(to.key, by.because)
    if (line === undefined) return refused(NOT_WRITTEN)
    const failed = (why: string): Way => {
      line.unreached(why)
      return { kind: 'failed', why }
    }
    if (addresses !== null && 'kind' in addresses) return failed(addresses.why)
    if (isGone()) return failed('the program went away')
    let up: Socket
    try {
      up = await dial(to, addresses)
    } catch (error) {
      return failed(
        error instanceof Error ? (Reflect.get(error, 'code') ?? error.message) : 'it failed',
      )
    }
    if (isGone()) {
      up.destroy()
      return failed('the program went away')
    }
    const before = { sent: up.bytesWritten, received: up.bytesRead }
    const over = line.connected(() => ({
      sentBytes: up.bytesWritten - before.sent,
      receivedBytes: up.bytesRead - before.received,
    }))
    running.add(up)
    up.once('close', () => {
      running.delete(up)
      over()
    })
    return { kind: 'through', up }
  }

  return Object.freeze({
    /** Held until there is an answer; a refusal is written down by then. */
    async way(client: Socket, to: Destination): Promise<Way> {
      underWay += 1
      const way = await passage(client, to)
      if (way.kind === 'through') way.up.once('close', () => (underWay -= 1))
      else underWay -= 1
      return way
    },
    heldBy: (holder: HolderId | null) => happen({ kind: 'held-by', holder }),
    answered: (holder: HolderId, to: DestinationKey, answer: ReachAnswer) =>
      happen({ kind: 'answered', for: holder, to, answer }),
    report: book.report,
    async shut(): Promise<void> {
      isShut = true
      happen({ kind: 'held-by', holder: null })
      for (const up of running) up.destroy()
      await book.end()
    },
  })
}
export type Door = ReturnType<typeof createDoor>
