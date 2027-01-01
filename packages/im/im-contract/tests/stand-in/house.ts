import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

/** The chat of a made-up company, as such a company writes one: everything that happened has a number, and whoever wants to hear asks for what came after one. */
export const HOUSE_TOKEN = 'house-stand-in'
export const HOUSE_BOT = { id: 'u-bot', name: '小助理' } as const
export type HousePerson = Readonly<{ id: string; name: string; title: string; guest: boolean }>
type Room = Readonly<{ id: string; name: string; direct: boolean; members: readonly string[] }>
export type HouseMessage = Readonly<{
  id: string
  room: string
  thread: string | null
  from: string
  text: string
  ref: string | null
  at: string
}>
export type HouseUpdate = Readonly<{
  seq: number
  type: 'message' | 'edit' | 'recall'
  /** The message it is about, as it is now. */
  message: HouseMessage
  room: Readonly<{ id: string; name: string; direct: boolean }>
  from: Readonly<{ id: string; name: string; guest: boolean; bot: boolean }>
  mentions: readonly string[]
}>
type Json = Record<string, unknown>

const PEOPLE: readonly HousePerson[] = [
  { id: 'u-li', name: '小李', title: '仓库', guest: false },
  { id: 'u-chen', name: '陈晨', title: '财务', guest: false },
  { id: 'u-wang', name: '王宁', title: '项目', guest: false },
  { id: 'u-out', name: '外部顾问', title: '', guest: true },
]
const ROOMS: readonly Room[] = [
  {
    id: 'r-huadong',
    name: '华东退货项目组',
    direct: false,
    members: ['u-li', 'u-chen', 'u-wang', HOUSE_BOT.id],
  },
]
const bodyOf = async (request: IncomingMessage): Promise<Json> => {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  return JSON.parse(Buffer.concat(parts).toString() || '{}') as Json
}

export async function startHouse() {
  const updates: HouseUpdate[] = []
  const messages: HouseMessage[] = []
  const rooms = [...ROOMS]
  const asks: string[] = []
  const faults = {
    offline: false,
    /** The next messages are taken, and the answer never arrives. */
    loseAnswers: 0,
    /** The next messages are told to come later. */
    tooSoon: 0,
    /** The next messages are refused with this. */
    refuse: null as string | null,
  }
  const personOf = (id: string) => PEOPLE.find(each => each.id === id)
  const roomOf = (id: string) => rooms.find(each => each.id === id)
  const directWith = (person: string): Room => {
    const id = `d-${person}`
    const there = roomOf(id)
    if (there !== undefined) return there
    const made = { id, name: '', direct: true, members: [person, HOUSE_BOT.id] }
    rooms.push(made)
    return made
  }
  const tells = (type: HouseUpdate['type'], message: HouseMessage) => {
    const room = roomOf(message.room)!
    const { name = HOUSE_BOT.name, guest = false } = personOf(message.from) ?? {}
    updates.push({
      seq: updates.length + 1,
      type,
      message,
      room: { id: room.id, name: room.name, direct: room.direct },
      from: { id: message.from, name, guest, bot: message.from === HOUSE_BOT.id },
      mentions: message.text.includes(`@${HOUSE_BOT.name}`) ? [HOUSE_BOT.id] : [],
    })
  }
  const puts = (given: Omit<HouseMessage, 'id' | 'at'>): HouseMessage => {
    const id = `m-${String(messages.length + 1)}`
    const message = { ...given, id, at: new Date().toISOString() }
    messages.push(message)
    tells('message', message)
    return message
  }

  function reads(url: URL): Json | null {
    const asked = (name: string) => url.searchParams.get(name)
    switch (url.pathname) {
      case '/api/me':
        return { ...HOUSE_BOT }
      case '/api/updates': {
        const after = Number(asked('after') ?? updates.length)
        const items = updates.filter(({ seq }) => seq > after).slice(0, 50)
        return { items, last: items.at(-1)?.seq ?? after }
      }
      case '/api/messages': {
        const [ref, room, thread, before] = ['ref', 'room', 'thread', 'before'].map(asked)
        const all = messages.filter(each => ref === null || each.ref === ref)
        const there = all.filter(
          each =>
            (room === null || each.room === room) &&
            (thread === null || each.thread === thread || each.id === thread),
        )
        const end = before === null ? there.length : there.findIndex(({ id }) => id === before)
        const items = there.slice(Math.max(0, end - 30), Math.max(0, end))
        return {
          items: items.map(each => ({
            ...each,
            name: personOf(each.from)?.name ?? HOUSE_BOT.name,
          })),
          more: end > 30,
        }
      }
      case '/api/directory': {
        const [words, id, room] = ['words', 'id', 'room'].map(asked)
        const members = room === null ? null : (roomOf(room!)?.members ?? [])
        const isMeant = (each: Readonly<{ id: string; name: string }>) =>
          id === null ? each.name.includes(words ?? '') : each.id === id
        return {
          people: PEOPLE.filter(each =>
            members === null ? isMeant(each) : members.includes(each.id),
          ),
          rooms:
            members === null
              ? rooms
                  .filter(each => !each.direct && isMeant(each))
                  .map(({ id, name }) => ({ id, name }))
              : [],
        }
      }
      default:
        return null
    }
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const says = (status: number, body: Json, headers: Record<string, string> = {}) =>
      response
        .writeHead(status, { 'content-type': 'application/json', ...headers })
        .end(JSON.stringify(body))
    if (faults.offline) return void request.socket.destroy()
    if (request.headers.authorization !== `Bearer ${HOUSE_TOKEN}`)
      return void says(401, { error: 'who are you' })
    asks.push(`${request.method ?? ''} ${url.pathname}`)
    if (request.method === 'POST' && url.pathname === '/api/messages') {
      const { room, person, thread = null, text, ref = null } = await bodyOf(request)
      if (faults.tooSoon > 0) {
        faults.tooSoon -= 1
        return void says(429, { error: 'too many' }, { 'retry-after': '2' })
      }
      if (faults.refuse !== null) return void says(403, { error: faults.refuse })
      const at = typeof person === 'string' ? directWith(person) : roomOf(String(room))
      if (at === undefined) return void says(404, { error: 'no such room' })
      const put = puts({
        room: at.id,
        thread: thread as string | null,
        from: HOUSE_BOT.id,
        text: String(text),
        ref: ref as string | null,
      })
      if (faults.loseAnswers > 0) {
        faults.loseAnswers -= 1
        return void request.socket.destroy()
      }
      return void says(200, { ...put })
    }
    const read = request.method === 'GET' ? reads(url) : null
    return void (read === null ? says(404, { error: 'no such thing' }) : says(200, read))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    host: `127.0.0.1:${String(port)}`,
    url: `http://127.0.0.1:${String(port)}`,
    faults,
    /** What was asked of it, in order. */
    asks,
    messages,
    room: ROOMS[0]!.id,
    /** Somebody says something; named in a group, the assistant is meant. */
    say: (from: string, room: string, text: string, thread: string | null = null) =>
      puts({ from, room, text, thread, ref: null }),
    directWith: (person: string) => directWith(person).id,
    recalls(id: string) {
      const message = messages.find(each => each.id === id)
      if (message !== undefined) tells('recall', { ...message, text: '' })
    },
    /** The last thing that happened is told once more under a new number, as such services do after a fall. */
    repeats() {
      const last = updates.at(-1)
      if (last !== undefined) updates.push({ ...last, seq: updates.length + 1 })
    },
    async close() {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}
export type House = Awaited<ReturnType<typeof startHouse>>
