import type { AttachedFile, Heard, Place, Press, Self, Speaker } from '@omne-harness/im-contract'
import type { Names, Room } from './names.ts'
import { mentionedIn, plainText } from './text.ts'

export type Message = Readonly<{
  subtype?: string
  user?: string
  bot_id?: string
  text?: string
  ts?: string
  thread_ts?: string
  edited?: Readonly<{ ts?: string }>
  files?: readonly Readonly<{ name?: string; mimetype?: string; filetype?: string }>[]
}>
export type MessageEvent = Message &
  Readonly<{
    type?: string
    channel?: string
    channel_type?: string
    message?: Message
    previous_message?: Message
    deleted_ts?: string
  }>

export const idOf = (channel: string, ts: string): string => `${channel}:${ts}`
export const channelOfId = (id: string): string => id.slice(0, id.lastIndexOf(':'))
export const tsOf = (id: string): string => id.slice(id.lastIndexOf(':') + 1)
export const instantOf = (ts: string): string => new Date(Number(ts) * 1_000).toISOString()

/** The kinds of message somebody says something with. The others tell of the room, and nobody answers them. */
const SAID = new Set([undefined, 'file_share', 'thread_broadcast', 'me_message', 'bot_message'])

type Told = Pick<Heard, 'id' | 'kind' | 'of'> & Readonly<{ message: Message }>
function toldBy(channel: string, event: MessageEvent): Told | null {
  const { subtype, ts = '' } = event
  if (subtype === 'message_changed') {
    const { message, previous_message: before } = event
    // A preview of a link or the first answer to it changes a message too: nobody edited it.
    if (message?.ts === undefined || message.edited === undefined) return null
    if (message.text === before?.text) return null
    const of = idOf(channel, message.ts)
    return { id: `${of}/${message.edited.ts ?? ts}`, kind: 'edited', of, message }
  }
  if (subtype === 'message_deleted') {
    if (event.deleted_ts === undefined) return null
    const of = idOf(channel, event.deleted_ts)
    const message = { ...event.previous_message, ts: event.deleted_ts, text: '' }
    return { id: `${of}/gone`, kind: 'withdrawn', of, message }
  }
  if (!SAID.has(subtype) || ts === '') return null
  return { id: idOf(channel, ts), kind: 'said', of: null, message: event }
}

/** One event in the shape every platform is turned into; null: nobody said anything by it. */
export async function heardOf(
  channel: string,
  event: MessageEvent,
  { names, self }: Readonly<{ names: Names; self: Self }>,
): Promise<Heard | null> {
  const told = toldBy(channel, event)
  if (told === null) return null
  const { id, kind, of, message } = told
  const room = await names.room(channel)
  const place = room?.place ?? placeBy(channel)
  const { text = '', ts = '', thread_ts: topic = null } = message
  const mentioned = mentionedIn(text)
  const known = await namesOf(mentioned, { names, self })
  return {
    id,
    kind,
    of,
    place,
    topic: place.kind === 'private' ? null : topic,
    // A thread of a private talk is no talk of its own: it hangs on one message, and answers it.
    quotes:
      place.kind === 'private' && topic !== null && topic !== ts ? idOf(channel, topic) : null,
    from: await speakerOf(message, { names, self, along: alongIn(place, room) }),
    addressed: mentioned.includes(self.id) ? 'yes' : 'no',
    text: plainText(text, user => known.get(user)),
    files: (message.files ?? []).map(fileOf),
    at: instantOf(kind === 'edited' ? (message.edited?.ts ?? ts) : ts),
  }
}

export type Pressed = Readonly<{
  type?: string
  user?: Readonly<{ id?: string }>
  container?: Readonly<{ type?: string; channel_id?: string; message_ts?: string }>
  actions?: readonly Readonly<{ type?: string; value?: string }>[]
}>
export function pressedOf({ type, user, container, actions }: Pressed): Press | null {
  const { channel_id: channel = '', message_ts: ts = '' } = container ?? {}
  const action = actions?.[0]
  if (type !== 'block_actions' || action?.type !== 'button' || action.value === undefined)
    return null
  if (user?.id === undefined || channel === '' || ts === '') return null
  const { id, kind } = placeBy(channel)
  return { from: user.id, place: { id, kind }, on: idOf(channel, ts), value: action.value }
}

/** Slack begins the ids of private talks with a letter of their own. */
const placeBy = (channel: string): Place => ({
  id: channel,
  name: channel,
  kind: channel.startsWith('D') ? 'private' : 'group',
})
const fileOf = ({
  name = 'file',
  mimetype,
  filetype = 'unknown',
}: NonNullable<Message['files']>[number]): AttachedFile => ({ name, type: mimetype ?? filetype })

async function namesOf(
  users: readonly string[],
  { names, self }: Readonly<{ names: Names; self: Self }>,
): Promise<ReadonlyMap<string, string>> {
  const known = new Map([[self.id, self.name]])
  for (const user of new Set(users)) {
    const found = known.has(user) ? undefined : await names.user(user)
    if (found !== undefined) known.set(user, found.name)
  }
  return known
}

type Along = Extract<Speaker['kind'], 'colleague' | 'outsider' | 'unknown'>
/** In a channel shared with another company everybody of both reads along. Whether it is, Slack cannot always say. */
const alongIn = ({ kind }: Place, room: Room | undefined): Along => {
  if (kind === 'private') return 'colleague'
  if (room === undefined) return 'unknown'
  return room.shared ? 'outsider' : 'colleague'
}

async function speakerOf(
  { user, bot_id: bot }: Message,
  { names, self, along }: Readonly<{ names: Names; self: Self; along: Along }>,
): Promise<Heard['from']> {
  if (user === self.id || (bot !== undefined && bot === self.bot))
    return { id: self.id, name: self.name, kind: 'bot' }
  if (bot !== undefined) return { id: user ?? bot, name: bot, kind: 'bot' }
  if (user === undefined) return { id: '', name: '', kind: 'unknown' }
  const known = await names.user(user)
  if (known === undefined) return { id: user, name: user, kind: 'unknown' }
  const kind = known.kind === 'colleague' ? along : known.kind
  return { id: user, name: known.name, kind }
}
