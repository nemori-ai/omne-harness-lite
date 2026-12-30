import { randomUUID } from 'node:crypto'
import type {
  DestinationKey,
  OpenedDestination,
  ReachAnswer,
  ReachQuestion,
} from '@omne-harness/execution-environment-contract'
import { keepChild } from './child.ts'
import type { DoorLimits } from './door.ts'
import type { HolderId } from './reach-table.ts'
import type { ConnectionRecord, DoorReport } from './record.ts'
import type { UpstreamSetting } from './upstream.ts'
import type { News, PortRange } from './wire.ts'

/** Answers what a connection of this holder may do. Whatever it throws lets nothing through. */
export type Asker = (question: ReachQuestion) => Promise<ReachAnswer>
export type Holder = Readonly<{ id: HolderId; ask: Asker }>

export type EgressProxyInput = Readonly<{
  /** Where every door listens; each sandbox has all but its own closed. */
  ports: PortRange
  limits: DoorLimits
  upstream?: UpstreamSetting
  diagnose?: (line: string) => void
}>
export type DoorInput = Readonly<{
  holder: Holder
  opened?: readonly OpenedDestination[]
  /** One line of the record. Until it is kept, the connection it tells of does not go. */
  write(record: ConnectionRecord): Promise<void>
}>

export interface EgressDoor {
  readonly port: number
  /** Settled once the proxy goes by it. Null: what is left running may use what was open already. */
  heldBy(holder: Holder | null): Promise<void>
  report(): Promise<DoorReport>
  close(): Promise<void>
}
export interface EgressProxy {
  readonly ports: PortRange
  /** Undefined: there is no way out now, neither for this sandbox nor by another way. */
  open(input: DoorInput): Promise<EgressDoor | undefined>
  close(): Promise<void>
}

type Kept = {
  readonly id: string
  readonly input: DoorInput
  port: number
  holder: Holder | null
  readonly asked: Map<string, AbortController>
  wentDown: boolean
}
const NOTHING: DoorReport = { reached: [], unreached: [], refused: [] }

const setIn = ({ limits, upstream }: EgressProxyInput) => ({ limits, upstream: upstream ?? null })

export function createEgressProxy(input: EgressProxyInput): EgressProxy {
  const { ports, diagnose = () => undefined } = input
  const doors = new Map<string, Kept>()
  const range = Array.from({ length: ports.count }, (_, index) => ports.from + index)
  const child = keepChild({ setting: setIn(input), diagnose, hear, down, back })

  async function answer({ door: id, holder, to }: Extract<News, { news: 'ask' }>) {
    const door = doors.get(id)
    const asker = door?.holder?.id === holder ? door.holder.ask : undefined
    if (door === undefined || asker === undefined) return
    const waiting = new AbortController()
    door.asked.set(to.key, waiting)
    const said = await Promise.resolve()
      .then(() => asker({ destination: to, signal: waiting.signal }))
      .catch((): ReachAnswer => ({ kind: 'unavailable' }))
    if (door.asked.get(to.key) === waiting) door.asked.delete(to.key)
    child.tell({ order: 'answer', door: id, holder, to: to.key, answer: said })
  }
  const letGo = (door: Kept | undefined, to: DestinationKey) => {
    door?.asked.get(to)?.abort()
    door?.asked.delete(to)
  }
  async function write({ line, door, record }: Extract<News, { news: 'write' }>) {
    let ok = false
    try {
      await doors.get(door)?.input.write(record)
      ok = doors.has(door)
    } catch (error) {
      diagnose(`a line of the record was not written: ${String(error)}`)
    }
    child.tell({ order: 'written', line, ok })
  }
  function hear(news: Exclude<News, { news: 'done' }>) {
    if (news.news === 'ask') void answer(news)
    else if (news.news === 'let-go') letGo(doors.get(news.door), news.to)
    else void write(news)
  }

  function down(): boolean {
    for (const door of doors.values()) {
      door.wentDown = true
      for (const waiting of door.asked.values()) waiting.abort()
      door.asked.clear()
      const lost = { kind: 'lost', call: door.holder?.id ?? null } as const
      void door.input.write(lost).catch(() => undefined)
    }
    return doors.size > 0
  }
  /** A door that comes back knows nothing, and what was brought for its first call is asked about again. */
  async function back() {
    await Promise.all(
      [...doors.values()].map(({ id, port, holder }) =>
        child.ask({
          order: 'open',
          door: id,
          ports: [port],
          holder: holder?.id ?? null,
          opened: [],
        }),
      ),
    )
  }

  function doorOf(door: Kept): EgressDoor {
    return Object.freeze({
      port: door.port,
      async heldBy(holder: Holder | null) {
        door.holder = holder
        await child.ask({ order: 'held-by', door: door.id, holder: holder?.id ?? null })
      },
      async report() {
        const told = (await child.ask({ order: 'report', door: door.id })) as DoorReport | undefined
        const isPart = door.wentDown || told === undefined
        door.wentDown = false
        return { ...(told ?? NOTHING), ...(isPart ? { lost: true as const } : {}) }
      },
      async close() {
        await child.ask({ order: 'close', door: door.id })
        for (const waiting of door.asked.values()) waiting.abort()
        doors.delete(door.id)
      },
    })
  }

  return Object.freeze({
    ports,
    async open(asked: DoorInput) {
      child.start()
      const id = randomUUID()
      const taken = new Set([...doors.values()].map(({ port }) => port))
      const door: Kept = {
        id,
        input: asked,
        port: 0,
        holder: asked.holder,
        asked: new Map(),
        wentDown: false,
      }
      doors.set(id, door)
      const port = await child.ask({
        order: 'open',
        door: id,
        ports: range.filter(each => !taken.has(each)),
        holder: asked.holder.id,
        opened: (asked.opened ?? []).map(({ destination, by }) => [destination.key, by] as const),
      })
      if (typeof port !== 'number') {
        doors.delete(id)
        return undefined
      }
      door.port = port
      return doorOf(door)
    },
    async close() {
      await child.close()
      doors.clear()
    },
  })
}
