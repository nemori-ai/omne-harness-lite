import {
  UNREACHABLE,
  type CardFace,
  type CardInput,
  type FindAnswer,
  type FindInput,
  type Place,
  type RecardInput,
  type SendAnswer,
  type SendInput,
} from '@omne-harness/im-contract'
import type { WebClient } from '@slack/web-api'
import { troubleOf } from './client.ts'
import { channelOfId, idOf, tsOf, type Message } from './hear.ts'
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

export const sendOnce = (writer: WebClient, { id, to, text }: SendInput): Promise<SendAnswer> =>
  postOnce(writer, id, to, { text: escapedText(text) })
export const cardOnce = (writer: WebClient, { id, person, face }: CardInput): Promise<SendAnswer> =>
  postOnce(writer, id, { place: null, person, topic: null }, shownAs(face))
/** To say the same of the same message twice changes nothing, so this may be tried again. */
export async function recard(client: WebClient, { message, face }: RecardInput): Promise<void> {
  await client.chat.update({
    channel: channelOfId(message),
    ts: tsOf(message),
    ...shownAs(face),
  })
}

const SECTION = 3_000
/** The words stand as they are, so nothing a colleague wrote in them is a link, a name or a call to somebody. */
function shownAs({ text, buttons }: CardFace) {
  const parts = ['']
  for (const letter of text) {
    if ((parts.at(-1) ?? '').length + letter.length > SECTION) parts.push('')
    parts[parts.length - 1] += letter
  }
  const plain = (words: string) => ({ type: 'plain_text' as const, text: words, emoji: false })
  const elements = buttons.map(({ value, label, isMain }) => ({
    type: 'button' as const,
    action_id: value,
    value,
    text: plain(label),
    ...(isMain ? { style: 'primary' as const } : {}),
  }))
  return {
    text: escapedText(text),
    blocks: [
      ...parts.map(part => ({ type: 'section' as const, text: plain(part) })),
      ...(elements.length === 0 ? [] : [{ type: 'actions' as const, elements }]),
    ],
  }
}

async function postOnce(
  writer: WebClient,
  id: string,
  to: To,
  says: Readonly<{ text: string }> | ReturnType<typeof shownAs>,
): Promise<SendAnswer> {
  let channel: string
  try {
    channel = await channelOf(writer, to)
  } catch (error) {
    // Nothing was said yet, so whatever went wrong here, the message did not go.
    const trouble = troubleOf(error)
    if (trouble.kind === 'too-soon') return trouble
    return refusedFor(trouble.kind === 'said' ? trouble.error : UNREACHABLE)
  }
  try {
    const { ts = '' } = await writer.chat.postMessage({
      channel,
      ...says,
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
    if (trouble.kind === 'not-made') return refusedFor(UNREACHABLE)
    return trouble.kind === 'too-soon' ? trouble : { kind: 'unknown', reason: 'no-answer' }
  }
}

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
