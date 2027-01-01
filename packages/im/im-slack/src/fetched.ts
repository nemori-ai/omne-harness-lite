import type { LinkInput } from '@omne-harness/im-contract'
import type { WebClient } from '@slack/web-api'
import { troubleOf } from './client.ts'
import { channelOfId, tsOf, type MessageEvent } from './hear.ts'

const PAGE = 200
type From = Readonly<{ reader: WebClient; goingOn: LinkInput['goingOn'] }>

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

/** Everything said since then, room by room and then in each thread that goes on, each oldest first. */
export async function* saidSince(
  oldest: string,
  { reader, goingOn }: From,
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
  for (const channel of rooms) yield* saidIn(reader, channel, null, oldest)
  // What hangs on a message is not in the history of its room, so each thread that goes on is asked for.
  for (const { place, topic, sent } of await goingOn())
    if (topic !== null && place !== null) yield* saidIn(reader, place, topic, oldest)
    else for (const id of sent) yield* saidIn(reader, channelOfId(id), tsOf(id), oldest)
}

async function* saidIn(
  reader: WebClient,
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
