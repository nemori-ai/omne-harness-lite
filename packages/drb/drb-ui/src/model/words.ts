import type {
  DrbActorBody,
  DrbAvailabilityBody,
  DrbBody,
  DrbEntryBody,
  DrbRefusalBody,
  DrbViewBody,
} from '@omne-harness/drb-protocol'
import type { StateLabel } from '@omne-harness/ui-kit'

export type Standing = DrbViewBody['standing']

/** The word of a standing; in use and awake is the normal one and has none. */
export const STANDING_WORD: Readonly<Record<Standing, StateLabel | null>> = {
  awake: null,
  sleeping: 'asleep',
  released: 'released',
}

export function standingOf(drb: DrbBody): Standing {
  return drb.life.state === 'open' ? drb.life.sleep : 'released'
}

/** How a session is said to a person: by the name the session interface gives it, else by the start of its id. */
export type SessionNaming = (session: string) => string
const cut = (id: string): string => (id.length > 16 ? `${id.slice(0, 8)}…` : id)
const NAME_LENGTH = 15
const cutName = (name: string): string => {
  const points = [...name]
  return points.length <= NAME_LENGTH ? name : `${points.slice(0, NAME_LENGTH).join('')}…`
}
export type MemberNaming = (path: readonly string[]) => string
export const memberById: MemberNaming = path => path.join('/')
export const sessionById: SessionNaming = session => `会话 ${cut(session)}`
export function sessionsNamed(names: ReadonlyMap<string, string>): SessionNaming {
  return session => {
    const name = names.get(session)
    return name === undefined ? sessionById(session) : `会话「${cutName(name)}」`
  }
}
/** A call as a person reads it: the start of its own id, not the whole reference. */
export function callText(call: string): string {
  const id = /call-([0-9a-f]{8})/u.exec(call)
  return id === null ? cut(call) : `${id[1] ?? ''}…`
}

export function actorText(actor: DrbActorBody, say: SessionNaming = sessionById): string {
  return actor.kind === 'person' ? '人' : `agent（${say(actor.consumer)}）`
}

/** What a person reads of an availability besides its state word: none for ready, the reason or next step else. */
export function availabilityText(availability: DrbAvailabilityBody): string | null {
  switch (availability.state) {
    case 'ready':
      return null
    case 'missing':
      return `缺 ${availability.condition}：${availability.next}`
    case 'unavailable':
      return `：${availability.reason}`
    case 'basis-unavailable':
      return `此刻问不到：${availability.reason}`
  }
}

export function refusalText(refusal: DrbRefusalBody): string {
  return `${refusal.reason}。下一步：${refusal.next}`
}

/** What a refused read draws: the domain's reason and next step, or that it is not there. */
export function refusedText(outcome: string, body: unknown): string {
  if (outcome === 'not-found') return '找不到这份 DRB：它不在，或已删除。'
  const refusal = body as DrbRefusalBody | undefined
  return refusal?.reason === undefined ? '服务端拒绝了这次读取。' : refusalText(refusal)
}

const LIFE_WORDS = {
  created: '建了它',
  adjusted: '调整了它',
  derived: '参考新建了它',
  slept: '让它睡了',
  woke: '叫醒了它',
  released: '释放了它',
  deleted: '删除了它',
} as const

export function entryText(
  entry: DrbEntryBody,
  say: SessionNaming = sessionById,
  member: MemberNaming = memberById,
): string {
  const { what } = entry
  const who = actorText(entry.by, say)
  switch (what.kind) {
    case 'operation':
      return `${who}经成员${member(what.member)}发起了 ${what.operation}`
    case 'call':
      return `第 ${String(what.of)} 条的调用是 ${callText(what.call)}`
    case 'no-call':
      return `第 ${String(what.of)} 条没有发出：${what.reason}`
    case 'handoff':
      return `${who}请${say(what.to)} 接手`
    case 'used':
      return `${who}让${say(what.consumer)} 用它`
    case 'left':
      return `${who}让${say(what.consumer)} 不再用它`
    case 'unsettled-at-release':
      return `调用 ${callText(what.call)} 在释放时结局不知道`
    default:
      return `${who}${LIFE_WORDS[what.kind]}（第 ${String(what.revision)} 版）`
  }
}

/** The call an operation led to, as the record has it: the most recent operation of that name on that member. */
export function callOf(
  recent: readonly DrbEntryBody[],
  member: string,
  operation: string,
): string | null {
  const done = [...recent]
    .reverse()
    .find(
      entry =>
        entry.what.kind === 'operation' &&
        entry.what.operation === operation &&
        entry.what.member.at(-1) === member,
    )
  if (done === undefined) return null
  const call = recent.find(entry => entry.what.kind === 'call' && entry.what.of === done.seq)
  return call?.what.kind === 'call' ? call.what.call : null
}
