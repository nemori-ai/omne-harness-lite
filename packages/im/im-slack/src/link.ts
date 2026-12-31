import { SocketModeClient } from '@slack/socket-mode'
import type { AccountFault, ImLink, LinkInput, Self } from '@omne-harness/im-contract'
import type { WebClient } from '@slack/web-api'
import { faultOf, KEYS, SILENT, troubleOf, type SlackEnvironment } from './client.ts'
import { heardOf, tsOf, type MessageEvent } from './hear.ts'
import { createBehind } from './behind.ts'
import { createNames } from './names.ts'

/** Slack tells of a message a little out of order, so what is fetched again starts a little earlier. */
const OVERLAP_S = 60
const PAGE = 200
const PONG_MS = 5_000
/** Its own waits grow without end; after a night without a network it would come back hours late. */
const AGAIN = { forever: true, factor: 1.5, minTimeout: 1_000, maxTimeout: 30_000 } as const

export class LinkFault extends Error {
  readonly fault: AccountFault
  constructor(fault: AccountFault) {
    super(`the account cannot be linked: ${fault.kind}`)
    this.fault = fault
  }
}

type Envelope = Readonly<{
  ack(): Promise<void>
  type: string
  body: Readonly<{ event?: MessageEvent & Readonly<{ user?: string }> }>
}>
type On = LinkInput & Readonly<{ self: Self; reader: WebClient; environment: SlackEnvironment }>

/** A room or a thread that is there no more has nothing left to be fetched, and holds up none of the others. */
const GONE = new Set([
  'channel_not_found',
  'not_in_channel',
  'is_archived',
  'thread_not_found',
  'message_not_found',
])
function orGone(error: unknown): null {
  const trouble = troubleOf(error)
  if (trouble.kind === 'said' && GONE.has(trouble.error)) return null
  throw error
}

const later = (a: string | null, b: string): string => (a !== null && Number(a) > Number(b) ? a : b)

/** Hears over one connection from this machine. An event is acknowledged once it is written down; what was said while nobody listened is fetched from where the last one is. */
export async function linkTo(on: On): Promise<ImLink> {
  const { self, reader, environment, signal } = on
  const names = createNames(reader, self.team)
  const working = new Set<Promise<unknown>>()
  const stopping = new AbortController()
  let isClosing = false

  const client = new SocketModeClient({
    appToken: on.keys[KEYS.app] ?? '',
    logger: SILENT,
    clientPingTimeout: PONG_MS,
    clientOptions: {
      slackApiUrl: environment.apiUrl,
      timeout: environment.timeoutMs,
      retryConfig: AGAIN,
    },
  })

  /** Everything up to here is written down: what is fetched again starts from it. It stands still while something before what is heard is not. */
  let reached = on.cursor
  let furthest = on.cursor
  const open = new Set<object>()
  const behind = createBehind({ round: catchesUp, stopped: stopping.signal })

  async function takes(channel: string, event: MessageEvent, ts: string): Promise<void> {
    const own = {}
    open.add(own)
    try {
      const heard = await heardOf(channel, event, { names, self })
      const isNext = open.size === 1 && !behind.isBehind()
      if (heard !== null) await on.taken(heard, isNext ? later(furthest, ts) : reached)
      furthest = later(furthest, ts)
    } catch (error) {
      looks()
      throw error
    } finally {
      open.delete(own)
      settles()
    }
  }
  const looks = (): void => {
    if (reached !== null) keep(behind.looks().then(settles))
  }
  function settles(): void {
    if (open.size === 0 && !behind.isBehind()) reached = furthest
  }

  async function arrived({ ack, type, body }: Envelope): Promise<void> {
    const { event } = body
    if (type === 'events_api' && event !== undefined) {
      const { channel = '' } = event
      if (event.type === 'message') await takes(channel, event, event.ts ?? '0')
      if (event.type === 'channel_left' || event.type === 'group_left')
        await on.moved(channel, 'out')
      if (event.type === 'member_joined_channel' && event.user === self.id)
        await on.moved(channel, 'in')
    }
    if (!isClosing) await ack()
  }

  async function* said(
    oldest: string,
  ): AsyncGenerator<Readonly<{ channel: string; event: MessageEvent }>> {
    const rooms: string[] = []
    let next: string | undefined
    do {
      const page = await reader.users.conversations({
        types: 'public_channel,private_channel,mpim,im',
        exclude_archived: true,
        limit: PAGE,
        ...(next === undefined ? {} : { cursor: next }),
      })
      rooms.push(...(page.channels ?? []).flatMap(({ id }) => (id === undefined ? [] : [id])))
      next = page.response_metadata?.next_cursor || undefined
    } while (next !== undefined)
    for (const channel of rooms) yield* saidIn(channel, null, oldest)
    // What hangs on a message is not in the history of its room, so each thread that goes on is asked for.
    for (const { place, topic, sent } of await on.goingOn())
      for (const thread of topic === null ? sent.map(tsOf) : [topic])
        yield* saidIn(place, thread, oldest)
  }

  async function* saidIn(
    channel: string,
    topic: string | null,
    oldest: string,
  ): AsyncGenerator<Readonly<{ channel: string; event: MessageEvent }>> {
    const found: MessageEvent[] = []
    let after: string | undefined
    do {
      const at = {
        channel,
        oldest,
        limit: PAGE,
        ...(after === undefined ? {} : { cursor: after }),
      }
      const read = await (
        topic === null
          ? reader.conversations.history(at)
          : reader.conversations.replies({ ...at, ts: topic })
      ).catch(orGone)
      if (read === null) return
      found.push(...((read.messages ?? []) as MessageEvent[]))
      after = read.response_metadata?.next_cursor || undefined
    } while (after !== undefined)
    const since = found.filter(({ ts = '0' }) => Number(ts) > Number(oldest))
    for (const event of since.toSorted((a, b) => Number(a.ts) - Number(b.ts)))
      yield { channel, event }
  }

  /** Rejects where anything could not be fetched or written down: then all of it is fetched again from the same place. */
  async function catchesUp(): Promise<void> {
    if (reached === null) return
    const from = String(Math.max(0, Number(reached) - OVERLAP_S))
    for await (const { channel, event } of said(from)) {
      if (isClosing) throw new Error('cut short')
      await takes(channel, event, event.ts ?? '0')
    }
  }

  const keep = (work: Promise<unknown>): void => {
    const held = work.catch(() => {})
    working.add(held)
    void held.then(() => working.delete(held))
  }
  client.on('slack_event', (envelope: Envelope) => keep(arrived(envelope)))
  client.on('connected', () => {
    on.state('linked')
    looks()
  })
  for (const gone of ['reconnecting', 'close'] as const)
    client.on(gone, () => {
      if (!isClosing) on.state('away')
    })

  const start = client.start.bind(client)
  /** The library links again by calling this from a listener, where nobody hears it fail. */
  client.start = async () => {
    try {
      return await start()
    } catch (error) {
      if (!isClosing && troubleOf(error).kind === 'said') on.lost(faultOf(error, KEYS.app))
      return {} as Awaited<ReturnType<typeof start>>
    }
  }

  let closing: Promise<void> | undefined
  const close = (): Promise<void> => {
    isClosing = true
    stopping.abort()
    signal.removeEventListener('abort', closes)
    closing ??= client.disconnect().then(async () => {
      await Promise.allSettled(working)
      client.removeAllListeners()
    })
    return closing
  }
  const closes = () => void close()
  signal.addEventListener('abort', closes)
  try {
    await start()
  } catch (error) {
    await close()
    throw new LinkFault(faultOf(error, KEYS.app))
  }
  // Whoever asked for it may be gone by now, and nobody would ever close it.
  if (signal.aborted) {
    await close()
    throw new LinkFault({ kind: 'unreachable', what: null })
  }
  // One that never listened before starts here: what is said from now on is not lost to a fall.
  reached ??= String(/* wall-clock: observation-time -- since when it listens */ Date.now() / 1_000)
  furthest ??= reached
  return { cursor: () => reached, close }
}
