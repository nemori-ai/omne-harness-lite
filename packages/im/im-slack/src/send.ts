import type { FindAnswer, FindInput, Place, SendAnswer, SendInput } from '@omne-harness/im-contract'
import type { WebClient } from '@slack/web-api'
import { troubleOf } from './client.ts'
import { idOf, type Message } from './hear.ts'
import { escapedText } from './text.ts'

const EVENT_TYPE = 'omne_im'
const PAGE = 200
const PAGES = 5

type To = SendInput['to']
/** A talk with one person has a place only once it was opened; opening it again gives the same one. */
async function channelOf(client: WebClient, { place, person }: To): Promise<string> {
  if (place !== null) return place.id
  const { channel } = await client.conversations.open({ users: person ?? '' })
  return channel?.id ?? ''
}

const AWAY = new Set(['not_in_channel', 'channel_not_found', 'is_archived'])
const refusedFor = (reason: string): SendAnswer => ({
  kind: 'refused',
  reason,
  gone: AWAY.has(reason),
})

export async function sendOnce(
  writer: WebClient,
  { id, to, text }: SendInput,
): Promise<SendAnswer> {
  let channel: string
  try {
    channel = await channelOf(writer, to)
  } catch (error) {
    // Nothing was said yet, so whatever went wrong here, the message did not go.
    const trouble = troubleOf(error)
    if (trouble.kind === 'too-soon') return trouble
    return refusedFor(trouble.kind === 'said' ? trouble.error : 'unreachable')
  }
  try {
    const { ts = '' } = await writer.chat.postMessage({
      channel,
      text: escapedText(text),
      unfurl_links: false,
      unfurl_media: false,
      metadata: { event_type: EVENT_TYPE, event_payload: { id } },
      ...(to.topic === null ? {} : { thread_ts: to.topic }),
    })
    return {
      kind: 'sent',
      id: idOf(channel, ts),
      place: channel,
      topic: topicOf(to.place, to.topic, ts),
    }
  } catch (error) {
    const trouble = troubleOf(error)
    if (trouble.kind === 'said') return refusedFor(trouble.error)
    if (trouble.kind === 'not-made') return refusedFor('unreachable')
    return trouble.kind === 'too-soon' ? trouble : { kind: 'unknown', reason: 'no-answer' }
  }
}

/** What is said in a room opens a thread there, and the answers hang on it. */
const topicOf = (place: Place | null, topic: string | null, ts: string): string | null =>
  place?.kind === 'group' ? (topic ?? ts) : null

type Marked = Message &
  Readonly<{ metadata?: Readonly<{ event_payload?: Readonly<{ id?: unknown }> }> }>
const UNREADABLE = new Set(['missing_scope', 'channel_not_found', 'not_in_channel', 'invalid_auth'])

/** Looks for one message of ours by the id it carries, or, where ids do not come back, by its words since it was given. */
export async function findSent(
  reader: WebClient,
  bot: string | null,
  { id, to, text, since, byText }: FindInput,
): Promise<FindAnswer> {
  const words = escapedText(text)
  const isIt = (message: Marked): boolean =>
    byText
      ? message.bot_id !== undefined && message.bot_id === bot && message.text === words
      : message.metadata?.event_payload?.id === id
  try {
    const channel = await channelOf(reader, to)
    // The clock of this machine may be a little ahead of the one of Slack.
    const oldest = String(Date.parse(since) / 1_000 - 60)
    let cursor: string | undefined
    for (let page = 0; page < PAGES; page += 1) {
      const at = { channel, oldest, limit: PAGE, include_all_metadata: true }
      const from = { ...at, ...(cursor === undefined ? {} : { cursor }) }
      const read =
        to.topic === null
          ? await reader.conversations.history(from)
          : await reader.conversations.replies({ ...from, ts: to.topic })
      const found = ((read.messages ?? []) as Marked[]).find(isIt)
      if (found?.ts !== undefined)
        return {
          kind: 'found',
          id: idOf(channel, found.ts),
          place: channel,
          topic: topicOf(to.place, to.topic, found.ts),
        }
      cursor = read.response_metadata?.next_cursor || undefined
      if (cursor === undefined) return { kind: 'not-there' }
    }
    return { kind: 'not-there' }
  } catch (error) {
    const trouble = troubleOf(error)
    return {
      kind: trouble.kind === 'said' && UNREADABLE.has(trouble.error) ? 'cannot' : 'not-there',
    }
  }
}
