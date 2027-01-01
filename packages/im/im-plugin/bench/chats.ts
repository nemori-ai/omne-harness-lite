import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  HOUSE_INTERFACE,
  HOUSE_TOKEN,
  startHouse,
  type HouseMessage,
  type HousePerson,
  type HouseUpdate,
} from '../../im-contract/tests/stand-in/house.ts'

/** The place of the example behind an interface of another kind, as such a company would hand it over. */
const OTHER_INTERFACE = `# 飞鸽（公司自研聊天）开放接口 v2

鉴权：请求头 X-Pigeon-Key: <应用密钥>。
除了鉴权不过（HTTP 401），都回 HTTP 200，看正文里的 ok。ok 为 false 时有 code：rate_limited（同时给 wait_ms）、forbidden、no_such_channel。

GET /v2/whoami → { "ok": true, "app": { "uid": 9001, "nick": "小助理" } }

GET /v2/feed?from=<游标> → { "ok": true, "events": [...], "next": "<游标>" }
从游标往后的事，新的在前，一次最多 50 件。不带 from，events 是空的，只给现在的游标。一件事：
{ "eid": 7, "what": "posted" | "changed" | "deleted", "mid": 1002, "channel": { "cid": "c:huadong", "title": "华东退货项目组", "type": "room" | "dm" }, "who": { "uid": 1001, "nick": "小李", "role": "employee" | "contractor" | "app" }, "body": "…", "root_mid": 1000 或 0, "at_uids": [9001], "ts": 1767200000000 }
root_mid 是话题头一条的 mid，0 是没有话题。contractor 不是本公司的人。

POST /v2/post，正文 { "cid": "…" 或 "to_uid": 1001, "root_mid": 0, "body": "…", "tag": "…" } → { "ok": true, "mid": 1003, "cid": "…" }
tag 可不填；填了，之后读消息时带回来。

GET /v2/log?cid=…&root_mid=…&before_mid=…&tag=… → { "ok": true, "messages": [{ "mid", "cid", "root_mid", "uid", "nick", "role", "body", "tag", "ts" }], "has_more": true }，旧的在前，一次 30 条。

GET /v2/search?q=<名字的一部分> → { "ok": true, "users": [{ "uid", "nick", "dept", "role" }], "channels": [{ "cid", "title" }] }
GET /v2/user?uid=… → { "ok": true, "user": { … } 或 null }
GET /v2/channel?cid=… → { "ok": true, "channel": { "cid", "title" } 或 null, "members": [{ "uid", "nick", "dept", "role" }] }
`
type Json = Record<string, unknown>
type Found = Readonly<{
  people: readonly HousePerson[]
  rooms: readonly Readonly<{ id: string; name: string }>[]
}>

const bodyOf = async (request: IncomingMessage): Promise<Json> => {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  return JSON.parse(Buffer.concat(parts).toString() || '{}') as Json
}
/** Numbers where the chat behind has names of its own. */
function numbered() {
  const ids: string[] = []
  return {
    out(id: string | null): number {
      if (id === null) return 0
      if (!ids.includes(id)) ids.push(id)
      return 1000 + ids.indexOf(id)
    },
    back: (number: unknown): string | null => ids[Number(number) - 1000] ?? null,
  }
}

async function startOther() {
  const house = await startHouse()
  const [people, messages] = [numbered(), numbered()]
  const channelOut = (id: string) => `c:${id}`
  const channelBack = (cid: unknown) => String(cid).replace(/^c:/u, '')
  const asks = async (path: string, fields: Json = {}, body?: Json): Promise<[number, Json]> => {
    const url = new URL(path, house.url)
    for (const [name, value] of Object.entries(fields))
      if (value !== null && value !== undefined) url.searchParams.set(name, String(value))
    const reply = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${HOUSE_TOKEN}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return [reply.status, (await reply.json()) as Json]
  }
  const found = async (fields: Json) => (await asks('/api/directory', fields))[1] as Found
  const personOut = ({ id, name, title, guest }: HousePerson) => ({
    uid: people.out(id),
    nick: name,
    dept: title ?? '',
    role: guest ? 'contractor' : 'employee',
  })
  const isApp = (id: string) => id === 'u-bot'
  const answers: Record<string, (asked: URLSearchParams, body: Json) => Promise<Json>> = {
    async '/v2/whoami'() {
      const [, me] = await asks('/api/me')
      return { app: { uid: people.out(me.id as string), nick: me.name } }
    },
    async '/v2/feed'(asked) {
      const from = asked.get('from')?.replace(/^cur-/u, '')
      const [, { items, last }] = await asks('/api/updates', { after: from })
      const events = (items as HouseUpdate[]).map(update => {
        const { seq, type, message, room, from: who, mentions } = update
        const { id, thread, text, at } = message
        return {
          eid: seq,
          what: { message: 'posted', edit: 'changed', recall: 'deleted' }[type],
          mid: messages.out(id),
          channel: {
            cid: channelOut(room.id),
            title: room.name,
            type: room.direct ? 'dm' : 'room',
          },
          who: {
            uid: people.out(who.id),
            nick: who.name,
            role: who.bot ? 'app' : who.guest ? 'contractor' : 'employee',
          },
          body: text,
          root_mid: messages.out(thread),
          at_uids: mentions.map(people.out),
          ts: Date.parse(at),
        }
      })
      return { events: events.toReversed(), next: `cur-${String(last)}` }
    },
    async '/v2/post'(_asked, { cid, to_uid: uid, root_mid: root, body: text, tag }) {
      const [status, put] = await asks(
        '/api/messages',
        {},
        {
          ...(cid === undefined || cid === null
            ? { person: people.back(uid) }
            : { room: channelBack(cid) }),
          thread: messages.back(root),
          text,
          ref: tag ?? null,
        },
      )
      if (status !== 200)
        return {
          ok: false,
          ...(status === 429
            ? { code: 'rate_limited', wait_ms: 2000 }
            : { code: status === 404 ? 'no_such_channel' : 'forbidden' }),
        }
      return { mid: messages.out(put.id as string), cid: channelOut(put.room as string) }
    },
    async '/v2/log'(asked) {
      const [, { items, more }] = await asks('/api/messages', {
        room: asked.has('cid') ? channelBack(asked.get('cid')) : null,
        thread: messages.back(asked.get('root_mid')),
        before: messages.back(asked.get('before_mid')),
        ref: asked.get('tag'),
      })
      const all = (items as (HouseMessage & { name: string })[]).map(
        ({ id, room, thread, from, name, text, ref, at }) => ({
          mid: messages.out(id),
          cid: channelOut(room),
          root_mid: messages.out(thread),
          uid: people.out(from),
          nick: name,
          role: isApp(from) ? 'app' : from === 'u-out' ? 'contractor' : 'employee',
          body: text,
          tag: ref,
          ts: Date.parse(at),
        }),
      )
      return { messages: all, has_more: more }
    },
    async '/v2/search'(asked) {
      const { people: users, rooms } = await found({ words: asked.get('q') ?? '' })
      const channels = rooms.map(({ id, name }) => ({ cid: channelOut(id), title: name }))
      return { users: users.map(personOut), channels }
    },
    async '/v2/user'(asked) {
      const [one] = (await found({ id: people.back(asked.get('uid')) ?? '-' })).people
      return { user: one === undefined ? null : personOut(one) }
    },
    async '/v2/channel'(asked) {
      const id = channelBack(asked.get('cid'))
      const [one] = (await found({ id })).rooms
      const members = (await found({ room: id })).people.map(personOut)
      const channel = one === undefined ? null : { cid: channelOut(one.id), title: one.name }
      return { channel, members }
    },
  }
  const server = createServer(async (request, response) => {
    const says = (status: number, body: Json) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (request.headers['x-pigeon-key'] !== HOUSE_TOKEN) return void says(401, { ok: false })
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const answer = answers[url.pathname]
    if (answer === undefined) return void says(404, { ok: false, code: 'no_such_path' })
    return void says(200, { ok: true, ...(await answer(url.searchParams, await bodyOf(request))) })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    ...house,
    host: `127.0.0.1:${String(port)}`,
    url: `http://127.0.0.1:${String(port)}`,
    async close() {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      await house.close()
    },
  }
}

export const CHATS = {
  house: { starts: startHouse, describes: HOUSE_INTERFACE },
  other: { starts: startOther, describes: OTHER_INTERFACE },
} as const
export const CHAT_TOKEN = HOUSE_TOKEN
