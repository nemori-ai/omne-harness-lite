import type { Place, Speaker } from '@omne-harness/im-contract'
import type { WebClient } from '@slack/web-api'

const KEPT = 2_000
const FRESH_MS = 30 * 60_000

export type Member = NonNullable<Awaited<ReturnType<WebClient['users']['info']>>['user']>
export type Known = Readonly<{ name: string; kind: Speaker['kind'] }>
export type Room = Readonly<{ place: Place; shared: boolean; with: string | null }>

const firstOf = (...names: readonly (string | undefined)[]): string | undefined =>
  names.find(name => name !== undefined && name.trim() !== '')
export const nameIn = (member: Member): string =>
  firstOf(member.profile?.display_name, member.profile?.real_name, member.real_name, member.name) ??
  String(member.id)
/** A guest, and somebody of another workspace, is outside the company. */
export const isOutsider = (member: Member, team: string | null): boolean =>
  member.is_restricted === true ||
  member.is_ultra_restricted === true ||
  member.is_stranger === true ||
  (team !== null && member.team_id !== undefined && member.team_id !== team)

/** Who and where the ids of events mean. What Slack cannot say now is not remembered. */
export function createNames(reader: WebClient, team: string | null, now: () => number = Date.now) {
  function remembered<T>(ask: (id: string) => Promise<T | undefined>) {
    const kept = new Map<string, Readonly<{ value: T; at: number }>>()
    return async (id: string): Promise<T | undefined> => {
      const known = kept.get(id)
      if (known !== undefined && now() - known.at < FRESH_MS) return known.value
      const value = await ask(id).catch(() => undefined)
      if (value === undefined) return known?.value
      kept.delete(id)
      kept.set(id, { value, at: now() })
      if (kept.size > KEPT) for (const oldest of [...kept.keys()].slice(0, 1)) kept.delete(oldest)
      return value
    }
  }
  const user = remembered<Known>(async id => {
    const { user: member } = await reader.users.info({ user: id })
    if (member === undefined) return undefined
    const kind = member.is_bot === true || id === 'USLACKBOT' ? 'bot' : null
    return {
      name: nameIn(member),
      kind: kind ?? (isOutsider(member, team) ? 'outsider' : 'colleague'),
    }
  })
  const room = remembered<Room>(async id => {
    const { channel } = await reader.conversations.info({ channel: id })
    if (channel === undefined) return undefined
    // The type of the library leaves out whom a private talk is with.
    const { user: whom } = channel as Readonly<{ user?: string }>
    const other = channel.is_im === true ? (whom ?? null) : null
    const name = other === null ? (channel.name ?? id) : ((await user(other))?.name ?? other)
    return {
      place: { id, name, kind: channel.is_im === true ? 'private' : 'group' },
      shared: channel.is_ext_shared === true,
      with: other,
    }
  })
  return { user, room }
}
export type Names = ReturnType<typeof createNames>
