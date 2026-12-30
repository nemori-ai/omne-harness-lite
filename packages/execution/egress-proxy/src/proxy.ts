import { fork, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type {
  DestinationKey,
  OpenedDestination,
  ReachAnswer,
  ReachQuestion,
} from '@omne-harness/execution-environment-contract'
import type { DoorLimits } from './door.ts'
import type { HolderId } from './reach-table.ts'
import type { ConnectionRecord, DoorReport } from './record.ts'
import type { UpstreamSetting } from './upstream.ts'
import type { News, Order, PortRange } from './wire.ts'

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
type Asking = Extract<Order, { n: number }>

const PROGRAM = new URL(
  import.meta.url.endsWith('.ts') ? './program.ts' : './program.js',
  import.meta.url,
)
const FIRST_WAIT_MS = 100
const LONGEST_WAIT_MS = 30_000
const NOTHING: DoorReport = { reached: [], unreached: [], refused: [] }

/** Keeps the process of the proxy going, answers for the doors, and writes down what they tell. */
export function createEgressProxy({
  ports,
  limits,
  upstream,
  diagnose = () => undefined,
}: EgressProxyInput): EgressProxy {
  const doors = new Map<string, Kept>()
  const replies = new Map<number, (value: unknown) => void>()
  let child: ChildProcess | undefined
  let serial = 0
  let wait = FIRST_WAIT_MS
  let retry: NodeJS.Timeout | undefined
  let isClosed = false
  const range = Array.from({ length: ports.count }, (_, index) => ports.from + index)

  const tell = (order: Order) => {
    if (child?.connected === true) child.send(order, () => undefined)
  }
  /** Undefined: the proxy went down before it answered. */
  const ask = (
    order: Asking extends infer A ? (A extends unknown ? Omit<A, 'n'> : never) : never,
  ) =>
    new Promise<unknown>(settle => {
      if (child?.connected !== true) return settle(undefined)
      const n = (serial += 1)
      replies.set(n, settle)
      tell({ ...order, n } as Order)
    })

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
    tell({ order: 'answer', door: id, holder, to: to.key, answer: said })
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
    tell({ order: 'written', line, ok })
  }
  const hear = (news: News) => {
    if (news.news === 'ask') void answer(news)
    else if (news.news === 'let-go') letGo(doors.get(news.door), news.to)
    else if (news.news === 'write') void write(news)
    else {
      replies.get(news.n)?.(news.value)
      replies.delete(news.n)
    }
  }

  function wentDown(code: number | null) {
    child = undefined
    for (const settle of replies.values()) settle(undefined)
    replies.clear()
    for (const door of doors.values()) {
      door.wentDown = true
      for (const waiting of door.asked.values()) waiting.abort()
      door.asked.clear()
      const lost = { kind: 'lost', at: Date.now(), call: door.holder?.id ?? null } as const
      void door.input.write(lost).catch(() => undefined)
    }
    if (isClosed) return
    diagnose(`the proxy went down (${code ?? 'killed'}) with ${doors.size} doors`)
    if (doors.size === 0) return
    retry = setTimeout(() => void comeBack(), wait)
    wait = Math.min(wait * 2, LONGEST_WAIT_MS)
  }
  /** A door that comes back knows nothing, and what was brought for its first call is asked about again. */
  async function comeBack() {
    start()
    await Promise.all(
      [...doors.values()].map(({ id, port, holder }) =>
        ask({ order: 'open', door: id, ports: [port], holder: holder?.id ?? null, opened: [] }),
      ),
    )
  }
  function start(): void {
    if (child !== undefined || isClosed) return
    const began = fork(PROGRAM, [], {
      // It gives back the memory of large transfers; nothing of this process goes along.
      env: { MallocLargeCache: '0' },
      execArgv: [],
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    })
    child = began
    began.stderr?.setEncoding('utf8').on('data', (text: string) => diagnose(text.trimEnd()))
    began.on('message', message => {
      wait = FIRST_WAIT_MS
      hear(message as News)
    })
    began.on('error', error => diagnose(String(error)))
    began.once('exit', code => wentDown(code))
    tell({ order: 'setting', setting: { limits, upstream: upstream ?? null } })
  }

  function doorOf(door: Kept): EgressDoor {
    return Object.freeze({
      port: door.port,
      async heldBy(holder: Holder | null) {
        door.holder = holder
        await ask({ order: 'held-by', door: door.id, holder: holder?.id ?? null })
      },
      async report() {
        const told = (await ask({ order: 'report', door: door.id })) as DoorReport | undefined
        const isPart = door.wentDown || told === undefined
        door.wentDown = false
        return { ...(told ?? NOTHING), ...(isPart ? { lost: true as const } : {}) }
      },
      async close() {
        await ask({ order: 'close', door: door.id })
        for (const waiting of door.asked.values()) waiting.abort()
        doors.delete(door.id)
      },
    })
  }

  return Object.freeze({
    ports,
    async open(input: DoorInput) {
      if (isClosed) return undefined
      start()
      const id = randomUUID()
      const taken = new Set([...doors.values()].map(({ port }) => port))
      const door: Kept = {
        id,
        input,
        port: 0,
        holder: input.holder,
        asked: new Map(),
        wentDown: false,
      }
      doors.set(id, door)
      const port = await ask({
        order: 'open',
        door: id,
        ports: range.filter(each => !taken.has(each)),
        holder: input.holder.id,
        opened: (input.opened ?? []).map(({ destination, by }) => [destination.key, by] as const),
      })
      if (typeof port !== 'number') {
        doors.delete(id)
        return undefined
      }
      door.port = port
      return doorOf(door)
    },
    async close() {
      isClosed = true
      clearTimeout(retry)
      const last = child
      if (last === undefined) return
      const gone = new Promise<void>(settle => last.once('exit', () => settle()))
      last.kill('SIGKILL')
      await gone
      doors.clear()
    },
  })
}
