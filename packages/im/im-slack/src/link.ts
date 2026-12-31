import { SocketModeClient } from '@slack/socket-mode'
import type { AccountFault, ImLink, LinkInput, Self } from '@omne-harness/im-contract'
import type { WebClient } from '@slack/web-api'
import { faultOf, KEYS, SILENT, troubleOf, type SlackEnvironment } from './client.ts'
import { heardOf, tsOf, type MessageEvent } from './hear.ts'
import { createNames } from './names.ts'

/** Slack tells of a message a little out of order, so what is fetched again starts a little earlier. */
const OVERLAP_S = 60
const PAGE = 200
const PAGES = 10
/** The library waits this long for a pong, and so long, times how often it failed, before it links again. */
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

const later = (a: string | null, b: string): string => (a !== null && Number(a) > Number(b) ? a : b)

/** Hears over one connection from this machine. An event is acknowledged once it is written down; what was said while nobody listened is fetched from where the last one is. */
export async function linkTo(on: On): Promise<ImLink> {
  const { self, reader, environment, signal } = on
  const names = createNames(reader, self.team)
  const working = new Set<Promise<unknown>>()
  let { cursor } = on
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

  async function takes(channel: string, event: MessageEvent, ts: string): Promise<void> {
    const heard = await heardOf(channel, event, { names, self })
    const next = later(cursor, ts)
    if (heard !== null) await on.taken(heard, next)
    cursor = next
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
    // What hangs on a message is not in the history of its room, so each thread that goes on is asked for.
    const threads = (await on.goingOn()).flatMap(({ place, topic, sent }) =>
      (topic === null ? sent.map(tsOf) : [topic]).map(ts => ({ channel: place, topic: ts })),
    )
    const asked = [...rooms.map(channel => ({ channel, topic: null })), ...threads]
    for (const { channel, topic } of asked) {
      const found: MessageEvent[] = []
      let after: string | undefined
      for (let page = 0; page < PAGES; page += 1) {
        const at = {
          channel,
          oldest,
          limit: PAGE,
          ...(after === undefined ? {} : { cursor: after }),
        }
        const read =
          topic === null
            ? await reader.conversations.history(at)
            : await reader.conversations.replies({ ...at, ts: topic })
        found.push(...((read.messages ?? []) as MessageEvent[]))
        after = read.response_metadata?.next_cursor || undefined
        if (after === undefined) break
      }
      // A thread always comes with the message it hangs on, however old that one is.
      const since = found.filter(({ ts = '0' }) => Number(ts) > Number(oldest))
      for (const event of since.toSorted((a, b) => Number(a.ts) - Number(b.ts)))
        yield { channel, event }
    }
  }

  async function catchesUp(): Promise<void> {
    if (cursor === null) return
    const from = String(Math.max(0, Number(cursor) - OVERLAP_S))
    for await (const { channel, event } of said(from)) {
      if (isClosing) return
      await takes(channel, event, event.ts ?? '0')
    }
  }

  const keep = (work: Promise<unknown>): void => {
    const held = work.catch(() => {})
    working.add(held)
    void held.then(() => working.delete(held))
  }
  // An event that could not be written down is not acknowledged: Slack sends it again.
  client.on('slack_event', (envelope: Envelope) => keep(arrived(envelope)))
  client.on('connected', () => {
    on.state('linked')
    keep(catchesUp())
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
  return { close }
}
