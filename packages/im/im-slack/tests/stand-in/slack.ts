import { createServer, type IncomingMessage } from 'node:http'
import { createServer as createSocket, type AddressInfo } from 'node:net'
import { createEmulator } from 'emulate'
import { WebSocketServer, type WebSocket } from 'ws'
import { BOT_SCOPES } from '../../src/manifest.ts'
import { page } from './page.ts'

/** A local stand-in for Slack, after its public documents. `emulate` keeps the workspace; this adds what it lacks: Socket Mode with its retries and refreshes, the events of messages, guests and shared channels, the scopes told with each answer, and the ways things go wrong. */
export type Colleague = Readonly<{ name: string; real: string; kind?: 'guest' | 'elsewhere' }>
export type SlackOptions = Readonly<{
  port?: number
  people?: readonly Colleague[]
  channels?: readonly Readonly<{ name: string; shared?: boolean }>[]
  /** When an event nobody acknowledged comes again. Slack: at once, after a minute, after five. */
  retriesMs?: readonly number[]
  /** How long an acknowledgement is waited for. Slack: three seconds. */
  ackMs?: number
}>
type Json = Record<string, any>
export const KEYS = { appToken: 'xapp-stand-in', botToken: 'xoxb-stand-in' } as const
export const BOT = { user: 'U_IM', bot: 'B_IM', app: 'A_IM' } as const
const TEAM = 'Acme'
const EVERYTHING = [
  ...BOT_SCOPES,
  'channels:join',
  'channels:manage',
  'channels:write',
  'groups:write',
  'reactions:read',
]
export const PEOPLE: readonly Colleague[] = [
  { name: 'xiaoli', real: '小李' },
  { name: 'chenchen', real: '陈晨' },
  { name: 'me', real: '王宁' },
  { name: 'guest', real: '外部顾问', kind: 'guest' },
]

const freePort = (): Promise<number> =>
  new Promise(resolve => {
    const probe = createSocket().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })
const read = (req: IncomingMessage): Promise<Buffer> =>
  new Promise(resolve => {
    const parts: Buffer[] = []
    req
      .on('data', (part: Buffer) => parts.push(part))
      .on('end', () => resolve(Buffer.concat(parts)))
  })
const given = (req: IncomingMessage, body: Buffer): Json =>
  (req.headers['content-type'] ?? '').includes('json')
    ? (JSON.parse(body.toString() || '{}') as Json)
    : Object.fromEntries(new URLSearchParams(body.toString()))

export async function startSlack(options: SlackOptions = {}) {
  const { people = PEOPLE, retriesMs = [0, 60_000, 300_000], ackMs = 3_000 } = options
  const channels = options.channels ?? [{ name: 'huadong' }]
  const [port, inner] = [options.port ?? (await freePort()), await freePort()]
  const base = `http://127.0.0.1:${String(port)}`
  const sockets = new Set<WebSocket>()
  const acks = new Map<string, () => void>()
  const timers = new Set<NodeJS.Timeout>()
  const events: Json[] = []
  /** Everything the bot was asked to do that leaves a trace, as it came in: what is there twice was asked twice. */
  const posted: Json[] = []
  let count = 0
  let isClosed = false
  const faults = {
    /** The next messages are taken, and the answer never arrives. */
    loseAnswers: 0,
    /** The next messages never arrive. */
    losePosts: 0,
    /** The next messages are told to come later. */
    tooSoon: 0,
    /** The next messages are refused with this. */
    refuse: null as string | null,
    /** The ids messages carry do not come back when they are read. */
    hidesIds: false,
    /** Nobody can link, and who was linked no more is. */
    offline: false,
    badKeys: new Set<keyof typeof KEYS>(),
    withoutScopes: new Set<string>(),
  }
  const tokenOf = (name: string): string => `xoxp-${name}`

  const call = async (token: string, method: string, args: Json = {}): Promise<Json> => {
    const answer = await fetch(`http://localhost:${String(inner)}/api/${method}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    })
    return (await answer.json()) as Json
  }
  const after = (ms: number, run: () => void): void => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!isClosed) run()
    }, ms)
    timers.add(timer)
  }
  const deliver = (type: string, payload: Json, extra: Json = {}): Promise<boolean> =>
    new Promise(resolve => {
      const envelope = `env-${String((count += 1))}`
      const socket = [...sockets].at(-1)
      if (socket === undefined) return resolve(false)
      const timer = setTimeout(() => done(false), ackMs)
      const done = (was: boolean): void => {
        clearTimeout(timer)
        acks.delete(envelope)
        resolve(was)
      }
      acks.set(envelope, () => done(true))
      socket.send(
        JSON.stringify({
          type,
          envelope_id: envelope,
          accepts_response_payload: false,
          payload,
          ...extra,
        }),
      )
    })
  /** An event is sent, and sent again until somebody acknowledges it or its three retries are over. */
  async function push(payload: Json, attempt = 0): Promise<void> {
    const retry = { retry_attempt: attempt, retry_reason: attempt === 0 ? '' : 'timeout' }
    if (await deliver('events_api', payload, retry)) return
    const wait = retriesMs[attempt]
    if (wait !== undefined) after(wait, () => void push(payload, attempt + 1))
  }
  function tell(event: Json, shared = false): Json {
    const payload = {
      token: 'stand-in',
      team_id: 'T_ACME',
      api_app_id: BOT.app,
      type: 'event_callback',
      event_id: `Ev${String(events.length).padStart(8, '0')}`,
      event_time: Math.floor(Date.now() / 1000),
      event_context: 'stand-in',
      is_ext_shared_channel: shared,
      authorizations: [
        {
          enterprise_id: null,
          team_id: 'T_ACME',
          user_id: BOT.user,
          is_bot: true,
          is_enterprise_install: false,
        },
      ],
      event,
    }
    events.push(payload)
    void push(payload)
    return payload
  }

  /** The event a message, an edit or a deletion makes. The assistant hears of its own messages too. */
  async function telling(
    method: string,
    token: string,
    args: Json,
    answer: Json,
    before: string,
  ): Promise<void> {
    const { channel } = await call(KEYS['botToken'], 'conversations.info', {
      channel: answer.channel,
    })
    if (channel === undefined || (channel.is_im !== true && channel.is_member === false)) return
    const who = await call(token, 'auth.test')
    const isBot = token === KEYS['botToken']
    const stamp = `${String(Date.now() / 1000)}00`
    const at = {
      channel: answer.channel,
      channel_type:
        channel.is_im === true ? 'im' : channel.is_private === true ? 'group' : 'channel',
    }
    const by = {
      type: 'message',
      user: who.user_id,
      ...(isBot ? { bot_id: BOT.bot, app_id: BOT.app } : {}),
    }
    const shared = isShared(channel.name)
    if (method === 'chat.postMessage') {
      const thread = answer.message?.thread_ts as string | undefined
      const files = args.files === undefined ? {} : { subtype: 'file_share', files: args.files }
      tell(
        {
          ...by,
          ...files,
          text: answer.message.text,
          ts: answer.ts,
          event_ts: answer.ts,
          ...(thread === undefined ? {} : { thread_ts: thread }),
          ...at,
        },
        shared,
      )
    } else if (method === 'chat.update')
      tell(
        {
          type: 'message',
          subtype: 'message_changed',
          hidden: true,
          ts: stamp,
          event_ts: stamp,
          ...at,
          message: {
            ...by,
            text: answer.text,
            ts: answer.ts,
            edited: { user: who.user_id, ts: stamp },
          },
          previous_message: { ...by, text: before, ts: answer.ts },
        },
        shared,
      )
    else
      tell(
        {
          type: 'message',
          subtype: 'message_deleted',
          hidden: true,
          ts: stamp,
          event_ts: stamp,
          deleted_ts: answer.ts,
          ...at,
          previous_message: { ...by, text: before, ts: answer.ts },
        },
        shared,
      )
  }
  /** Whoever posted does not wait for the event of it, and it may come to a workspace that is gone by then. */
  const tellOf = (...told: Parameters<typeof telling>): void =>
    void telling(...told).catch(() => {})
  const isShared = (name: string | undefined): boolean =>
    channels.some(each => each.name === name && each.shared === true)

  const scopes = (): string => EVERYTHING.filter(each => !faults.withoutScopes.has(each)).join(',')
  const memberOf = (user: Json): Json => {
    const known = people.find(({ name }) => name === user.name)
    if (known === undefined) return user
    return { ...user, profile: { ...user.profile, display_name: known.real }, ...standingOf(known) }
  }
  const standingOf = (known: Colleague): Json => {
    if (known.kind === 'guest') return { is_restricted: true }
    return known.kind === 'elsewhere' ? { team_id: 'T_OTHER', is_stranger: true } : {}
  }
  /** What `emulate` answers, with what Slack says besides. */
  function dressed(method: string, args: Json, answer: Json): Json {
    if (method === 'users.info' && answer.user !== undefined)
      return { ...answer, user: memberOf(answer.user) }
    if (method === 'users.list' && answer.members !== undefined)
      return { ...answer, members: (answer.members as Json[]).map(memberOf) }
    const told = (channel: Json): Json => ({ ...channel, is_ext_shared: isShared(channel.name) })
    if (method === 'conversations.info' && answer.channel !== undefined)
      return { ...answer, channel: told(answer.channel) }
    if (method === 'users.conversations' && answer.channels !== undefined)
      return { ...answer, channels: (answer.channels as Json[]).map(told) }
    if (method === 'conversations.history' || method === 'conversations.replies') {
      const isAsked = String(args.include_all_metadata) === 'true' && !faults.hidesIds
      const messages = ((answer.messages ?? []) as Json[]).filter(
        ({ ts }) => Number(ts) > Number(args.oldest ?? 0) || ts === args.ts,
      )
      return {
        ...answer,
        messages: messages.map(({ metadata, ...message }) =>
          isAsked && metadata != null ? { ...message, metadata } : message,
        ),
      }
    }
    return answer
  }

  const server = createServer(async (req, res) => {
    const body = await read(req)
    const url = req.url ?? '/'
    const json = (value: unknown, status = 200, headers: Record<string, string> = {}): void =>
      void res
        .writeHead(status, { 'content-type': 'application/json', ...headers })
        .end(JSON.stringify(value))
    if (url === '/play')
      return void res
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(page(people))
    if (url === '/play/act') return json(await act(JSON.parse(body.toString()) as Json))
    if (url === '/stand-in/interactions') {
      const payload = JSON.parse(
        new URLSearchParams(body.toString()).get('payload') ?? '{}',
      ) as Json
      const was = await deliver('interactive', { ...payload, trigger_id: 'stand-in' })
      return void res.writeHead(was ? 200 : 503).end()
    }
    const method = /^\/api\/([\w.]+)/u.exec(url)?.[1]
    if (method === undefined) return void res.writeHead(404).end()
    const args = given(req, body)
    const token =
      (req.headers.authorization ?? '').replace('Bearer ', '') || String(args.token ?? '')
    if (method === 'apps.connections.open') {
      if (faults.offline) return void req.socket.destroy()
      if (token !== KEYS['appToken'] || faults.badKeys.has('appToken'))
        return json({
          ok: false,
          error: token.startsWith('xoxb') ? 'not_allowed_token_type' : 'invalid_auth',
        })
      if (faults.withoutScopes.has('connections:write'))
        return json({
          ok: false,
          error: 'missing_scope',
          needed: 'connections:write',
          provided: '',
        })
      return json({
        ok: true,
        url: `ws://127.0.0.1:${String(port)}/link/?ticket=stand-in&app_id=${BOT.app}`,
      })
    }
    const isBot = token === KEYS['botToken']
    if ((isBot && faults.badKeys.has('botToken')) || (!isBot && !token.startsWith('xoxp-')))
      return json({ ok: false, error: token === '' ? 'not_authed' : 'invalid_auth' })
    if (isBot && faults.offline) return void req.socket.destroy()
    const isPost = isBot && method === 'chat.postMessage'
    if (isPost) {
      if (faults.tooSoon > 0) {
        faults.tooSoon -= 1
        return json({ ok: false, error: 'ratelimited' }, 429, { 'retry-after': '1' })
      }
      if (faults.refuse !== null) return json({ ok: false, error: faults.refuse })
      if (faults.losePosts > 0) {
        faults.losePosts -= 1
        return void req.socket.destroy()
      }
      posted.push(args)
    }
    const parsed = parsedArgs(args)
    if (method === 'users.conversations') {
      const listed = await call(token, 'conversations.list', { ...parsed, limit: 1000 })
      const mine = ((listed.channels ?? []) as Json[]).filter(
        each => each.is_im === true || each.is_member !== false,
      )
      const answer = { ok: true, channels: mine, response_metadata: { next_cursor: '' } }
      return json(dressed(method, args, answer))
    }
    const before =
      method === 'chat.update' || method === 'chat.delete' ? await textOf(token, parsed) : ''
    const answer = await call(token, method, parsed)
    if (isPost && faults.loseAnswers > 0) {
      faults.loseAnswers -= 1
      if (answer.ok === true) tellOf(method, token, args, answer, before)
      return void req.socket.destroy()
    }
    if (answer.ok === true && ['chat.postMessage', 'chat.update', 'chat.delete'].includes(method))
      tellOf(method, token, parsed, answer, before)
    json(dressed(method, args, answer), 200, isBot ? { 'x-oauth-scopes': scopes() } : {})
  })
  /** The library writes what is no text as JSON into a form. */
  function parsedArgs(args: Json): Json {
    const one = (value: unknown): unknown => {
      if (typeof value !== 'string' || !/^[[{]/u.test(value)) return value
      try {
        return JSON.parse(value)
      } catch {
        return value
      }
    }
    return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, one(value)]))
  }
  const messagesIn = async (
    channel: string,
    token = tokenOf(people[0]?.name ?? ''),
  ): Promise<readonly Json[]> => {
    const { messages = [] } = await call(token, 'conversations.history', { channel, limit: 200 })
    const all: Json[] = []
    for (const message of messages as Json[]) {
      const thread =
        Number(message.reply_count ?? 0) > 0
          ? await call(token, 'conversations.replies', { channel, ts: message.ts })
          : null
      all.push(...((thread?.messages as Json[] | undefined) ?? [message]))
    }
    return all.toSorted((a, b) => Number(a.ts) - Number(b.ts))
  }
  const textOf = async (token: string, { channel, ts }: Json): Promise<string> =>
    String((await messagesIn(channel, token)).find(message => message.ts === ts)?.text ?? '')

  const links = new WebSocketServer({ server, path: '/link/' })
  links.on('connection', socket => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('message', data => {
      const { envelope_id: envelope } = JSON.parse(String(data)) as Json
      acks.get(envelope)?.()
    })
    socket.send(
      JSON.stringify({
        type: 'hello',
        num_connections: sockets.size,
        connection_info: { app_id: BOT.app },
        debug_info: {
          host: 'stand-in',
          started: '',
          build_number: 1,
          approximate_connection_time: 18_060,
        },
      }),
    )
  })
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve))
  const users = people.map(({ name, real }) => ({ name, real_name: real }))
  const emulator = await createEmulator({
    service: 'slack',
    port: inner,
    seed: {
      slack: {
        team: { name: TEAM },
        users,
        channels: channels.map(({ name }) => ({ name })),
        oauth_apps: [
          {
            app_id: BOT.app,
            client_id: 'c',
            client_secret: 's',
            name: '助理',
            redirect_uris: [],
            scopes: EVERYTHING,
            bot_id: BOT.bot,
            bot_user_id: BOT.user,
            interactivity_url: `${base}/stand-in/interactions`,
          },
        ],
        tokens: [
          {
            token: KEYS['botToken'],
            user: BOT.user,
            type: 'bot',
            app_id: BOT.app,
            scopes: EVERYTHING,
          },
          ...people.map(({ name }) => ({
            token: tokenOf(name),
            type: 'user',
            user: name,
            scopes: EVERYTHING,
          })),
        ],
      },
    },
  } as unknown as Parameters<typeof createEmulator>[0])

  const through = async (as: string, method: string, args: Json): Promise<Json> => {
    const answer = await fetch(`${base}/api/${method}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenOf(as)}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    })
    return (await answer.json()) as Json
  }
  const roomIds = new Map<string, string>()
  const first = people[0]?.name ?? ''
  const { channels: made = [] } = await call(tokenOf(first), 'conversations.list', {
    types: 'public_channel',
    limit: 1000,
  })
  for (const { id, name } of made as Json[]) {
    if (!channels.some(each => each.name === name)) continue
    roomIds.set(name, id)
    for (const { name: person } of people)
      await call(tokenOf(person), 'conversations.join', { channel: id })
    await call(KEYS['botToken'], 'conversations.join', { channel: id })
  }
  const userIds = new Map<string, string>()
  for (const { name } of people)
    userIds.set(name, String((await call(tokenOf(name), 'auth.test')).user_id))

  /** What the page does, in the name of the colleague it plays. */
  async function act({ as, what, ...args }: Json): Promise<unknown> {
    if (what === 'rooms') {
      const { channels: seen = [] } = await call(tokenOf(as), 'conversations.list', {
        types: 'public_channel,private_channel,im',
      })
      const names = new Map(
        [...userIds].map(([name, id]) => [
          id,
          people.find(each => each.name === name)?.real ?? name,
        ]),
      )
      return Promise.all(
        (seen as Json[])
          .filter(each => each.is_im === true || roomIds.has(each.name))
          .map(async room => ({
            id: room.id,
            name: room.is_im === true ? '跟助理的私聊' : `#${String(room.name)}`,
            messages: (await messagesIn(room.id, tokenOf(as))).map(message => ({
              ...message,
              who:
                message.bot_id !== undefined || message.user === BOT.user
                  ? '助理'
                  : (names.get(message.user) ?? message.user),
            })),
          })),
      )
    }
    if (what === 'dm') return slack.open(as)
    if (what === 'say')
      return slack.say(
        as,
        args.channel,
        args.text,
        args.thread === undefined ? {} : { thread: args.thread },
      )
    if (what === 'press') return slack.press(as, args.channel, args.ts, args.action)
    return { ok: false, error: 'unknown' }
  }

  const slack = {
    url: base,
    apiUrl: `${base}/api/`,
    faults,
    events,
    posted,
    links: () => sockets.size,
    room: (name: string): string => roomIds.get(name) ?? '',
    user: (name: string): string => userIds.get(name) ?? '',
    messages: messagesIn,
    /** What one of them sees there: a private talk is seen by whoever is in it. */
    reads: (as: string, channel: string) => messagesIn(channel, tokenOf(as)),
    /** The private talk of a colleague with the assistant. */
    async open(as: string): Promise<string> {
      const { channel } = await through(as, 'conversations.open', { users: BOT.user })
      return String(channel?.id ?? '')
    },
    async say(
      as: string,
      channel: string,
      text: string,
      more: { thread?: string; files?: readonly Json[] } = {},
    ): Promise<string> {
      const { ts } = await through(as, 'chat.postMessage', {
        channel,
        text,
        ...(more.thread === undefined ? {} : { thread_ts: more.thread }),
        ...(more.files === undefined ? {} : { files: more.files }),
      })
      return String(ts)
    },
    edit: (as: string, channel: string, ts: string, text: string) =>
      through(as, 'chat.update', { channel, ts, text }),
    erase: (as: string, channel: string, ts: string) => through(as, 'chat.delete', { channel, ts }),
    /** Whether whoever listens took it. */
    async press(as: string, channel: string, ts: string, action: string): Promise<boolean> {
      const answer = await fetch(
        `http://localhost:${String(inner)}/_slack/simulate/block-actions`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${tokenOf(as)}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            channel,
            message_ts: ts,
            action_id: action,
            user: userIds.get(as),
          }),
        },
      )
      return ((await answer.json()) as Json).ok === true
    },
    /** The same event once more, as after an acknowledgement that got lost. */
    again: (payload: Json, attempt = 1) =>
      deliver('events_api', payload, { retry_attempt: attempt, retry_reason: 'timeout' }),
    leaves: (channel: string) =>
      tell({
        type: 'channel_left',
        channel,
        actor_id: userIds.get(first),
        event_ts: String(Date.now() / 1000),
      }),
    /** The connection breaks. */
    drop: () => {
      for (const socket of sockets) socket.terminate()
    },
    /** Slack asks for a new connection, as it does every few hours. */
    refresh: () => {
      const message = {
        type: 'disconnect',
        reason: 'refresh_requested',
        debug_info: { host: 'stand-in' },
      }
      for (const socket of sockets) socket.send(JSON.stringify(message))
    },
    async close(): Promise<void> {
      isClosed = true
      for (const timer of timers) clearTimeout(timer)
      for (const socket of sockets) socket.terminate()
      links.close()
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
      await emulator.close()
    },
  }
  return slack
}
export type StandIn = Awaited<ReturnType<typeof startSlack>>
