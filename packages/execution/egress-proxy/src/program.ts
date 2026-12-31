import { destinationOf, type DestinationKey } from '@omne-harness/execution-environment-contract'
import { createDoor, type Door } from './door.ts'
import { listenFor, type Listening } from './listener.ts'
import type { ConnectionRecord } from './record.ts'
import { createUpstream, type Upstream } from './upstream.ts'
import type { News, Order, ProgramSetting } from './wire.ts'

// A process of its own: it reads bytes of programs nobody trusts, and holds no sign-in and no conversation.
const tell = (news: News) => void process.send?.(news)

const doors = new Map<string, Readonly<{ door: Door; listening: Listening }>>()
const lines = new Map<number, (ok: boolean) => void>()
let written = 0
let setting: ProgramSetting = { limits: { holdMs: 0, connections: 0 }, upstream: null }
let upstream: Upstream | undefined

const writeFor = (door: string) => (record: ConnectionRecord) =>
  new Promise<boolean>(settle => {
    const line = (written += 1)
    lines.set(line, settle)
    tell({ news: 'write', line, door, record })
  })

async function open({ door: id, holder, opened, ports }: Extract<Order, { order: 'open' }>) {
  const door = createDoor({ holder, opened }, setting.limits, {
    ask: (asked, to) => tell({ news: 'ask', door: id, holder: asked, to: destinationOf(to)! }),
    letGo: (asked: string, to: DestinationKey) =>
      tell({ news: 'let-go', door: id, holder: asked, to }),
    write: writeFor(id),
    ...(upstream === undefined ? {} : { upstream }),
  })
  const listening = await listenFor(door, ports, setting.limits.connections)
  if (listening === undefined) return null
  doors.set(id, { door, listening })
  return listening.port
}

async function close(id: string) {
  const known = doors.get(id)
  if (known === undefined) return
  doors.delete(id)
  known.listening.close()
  await known.door.shut()
}

async function follow(order: Order): Promise<void> {
  switch (order.order) {
    case 'setting':
      setting = order.setting
      upstream = setting.upstream === null ? undefined : createUpstream(setting.upstream)
      return
    case 'answer':
      return doors.get(order.door)?.door.answered(order.holder, order.to, order.answer)
    case 'written':
      lines.get(order.line)?.(order.ok)
      lines.delete(order.line)
      return
    case 'open':
      return tell({ news: 'done', n: order.n, value: await open(order) })
    case 'held-by':
      doors.get(order.door)?.door.heldBy(order.holder)
      return tell({ news: 'done', n: order.n, value: null })
    case 'report':
      return tell({ news: 'done', n: order.n, value: doors.get(order.door)?.door.report() ?? null })
    case 'close':
      await close(order.door)
      return tell({ news: 'done', n: order.n, value: null })
    default: {
      const exhaustive: never = order
      return exhaustive
    }
  }
}

process.on('message', (order: Order) => void follow(order))
process.on('disconnect', () => process.exit(0))
