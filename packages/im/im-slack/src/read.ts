import type {
  Group,
  HistoryAnswer,
  HistoryInput,
  PeopleAnswer,
  PeopleInput,
  Person,
  Self,
  Shown,
} from '@omne-harness/im-contract'
import type { WebClient } from '@slack/web-api'
import { troubleOf } from './client.ts'
import { heardOf, instantOf, tsOf, type MessageEvent } from './hear.ts'
import { createNames, isOutsider, nameIn, type Member } from './names.ts'

const PAGE = 200
const USER_PAGES = 25
const FOUND = 20
const LISTED = 100

const why = (error: unknown): string => {
  const trouble = troubleOf(error)
  return trouble.kind === 'said' ? trouble.error : 'unreachable'
}

export async function historyOf(
  reader: WebClient,
  self: Self,
  { place, topic, before, limit }: HistoryInput,
): Promise<HistoryAnswer> {
  const names = createNames(reader, self.team)
  const at = { channel: place.id, limit, ...(before === null ? {} : { latest: tsOf(before) }) }
  try {
    const read =
      topic === null
        ? await reader.conversations.history(at)
        : await reader.conversations.replies({ ...at, ts: topic })
    const messages: Shown[] = []
    const inOrder = ((read.messages ?? []) as MessageEvent[]).toSorted(
      (a, b) => Number(a.ts) - Number(b.ts),
    )
    for (const event of inOrder) {
      const heard = await heardOf(place.id, event, { names, self })
      if (heard?.kind === 'said')
        messages.push({
          id: heard.id,
          from: heard.from,
          text: heard.text,
          at: instantOf(event.ts ?? '0'),
        })
    }
    return {
      kind: 'read',
      messages,
      more: read.has_more === true ? (messages[0]?.id ?? null) : null,
    }
  } catch (error) {
    return { kind: 'unavailable', reason: why(error) }
  }
}

const personOf = (member: Member, id: string, self: Self): Person => ({
  id,
  name: nameIn(member),
  title: member.profile?.title?.trim() || null,
  outside: isOutsider(member, self.team),
})
type Named = Readonly<{ found: Person; names: readonly string[] }>
async function everybody(reader: WebClient, self: Self): Promise<readonly Named[]> {
  const people: Named[] = []
  let cursor: string | undefined
  for (let page = 0; page < USER_PAGES; page += 1) {
    const at = { limit: PAGE, ...(cursor === undefined ? {} : { cursor }) }
    const read = await reader.users.list(at)
    for (const member of read.members ?? []) {
      if (member.id === undefined || member.deleted === true) continue
      if (member.is_bot === true || member.id === 'USLACKBOT') continue
      const { profile, real_name: real = '', name: handle = '' } = member
      people.push({
        found: personOf(member, member.id, self),
        names: [nameIn(member), profile?.real_name ?? real, handle],
      })
    }
    cursor = read.response_metadata?.next_cursor || undefined
    if (cursor === undefined) break
  }
  return people
}

async function rooms(reader: WebClient): Promise<readonly Group[]> {
  const read = await reader.users.conversations({
    types: 'public_channel,private_channel',
    exclude_archived: true,
    limit: PAGE,
  })
  return (read.channels ?? []).flatMap(({ id, name, is_ext_shared: outside = false }) =>
    id === undefined ? [] : [{ id, name: name ?? id, kind: 'group' as const, outside }],
  )
}

/** Slack says for an id that means nothing that it does not exist, and not that it could not look. */
const NOBODY: ReadonlySet<string> = new Set([
  'user_not_found',
  'user_not_visible',
  'channel_not_found',
])
const orNothing = (error: unknown): undefined => {
  const trouble = troubleOf(error)
  if (trouble.kind === 'said' && NOBODY.has(trouble.error)) return undefined
  throw error
}
/** Slack begins the ids of people and of rooms with letters of their own. */
async function meantBy(reader: WebClient, self: Self, id: string): Promise<PeopleAnswer> {
  if (/^[UW]/u.test(id)) {
    const member = (await reader.users.info({ user: id }).catch(orNothing))?.user
    const isPerson = member !== undefined && member.is_bot !== true && member.deleted !== true
    return { kind: 'read', people: isPerson ? [personOf(member, id, self)] : [], groups: [] }
  }
  const room = (await reader.conversations.info({ channel: id }).catch(orNothing))?.channel
  const isGroup = room !== undefined && room.is_im !== true
  const outside = room?.is_ext_shared === true
  const group = { id, name: room?.name ?? id, kind: 'group', outside } as const
  return { kind: 'read', people: [], groups: isGroup ? [group] : [] }
}

/** Everybody whose name has the words in it, the ones whose whole name it is first; or who is in a group. */
export async function peopleOf(
  reader: WebClient,
  self: Self,
  { find }: PeopleInput,
): Promise<PeopleAnswer> {
  try {
    if ('group' in find) {
      const names = createNames(reader, self.team)
      const { members = [] } = await reader.conversations.members({
        channel: find.group,
        limit: LISTED,
      })
      const people: Person[] = []
      for (const id of members) {
        const known = await names.user(id)
        if (known !== undefined && known.kind !== 'bot')
          people.push({ id, name: known.name, title: null, outside: known.kind === 'outsider' })
      }
      return { kind: 'read', people, groups: [] }
    }
    if ('id' in find) return await meantBy(reader, self, find.id)
    const wanted = find.name.trim().replace(/^[@#]/u, '').toLowerCase()
    const matching = <T>(all: readonly Readonly<{ found: T; names: readonly string[] }>[]) => {
      const has = all.filter(({ names }) => names.some(name => name.toLowerCase().includes(wanted)))
      const isWhole = ({ names }: (typeof has)[number]) =>
        names.some(name => name.toLowerCase() === wanted)
      return [...has.filter(isWhole), ...has.filter(each => !isWhole(each))]
        .slice(0, FOUND)
        .map(({ found }) => found)
    }
    const [people, groups] = [await everybody(reader, self), await rooms(reader)]
    const named = groups.map(found => ({ found, names: [found.name] }))
    return { kind: 'read', people: matching(people), groups: matching(named) }
  } catch (error) {
    return { kind: 'unavailable', reason: why(error) }
  }
}
