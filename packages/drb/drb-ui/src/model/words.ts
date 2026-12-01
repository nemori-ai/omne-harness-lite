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

/** How a session is said to a person: by the name the session interface gives it, else as one session, never by its id. */
export type SessionNaming = (session: string) => string
const NAME_LENGTH = 15
const cutName = (name: string): string => {
  const points = [...name]
  return points.length <= NAME_LENGTH ? name : `${points.slice(0, NAME_LENGTH).join('')}…`
}
export type MemberNaming = (path: readonly string[]) => string
export const memberById: MemberNaming = path => path.join('/')
const UNNAMED = '一个会话'
export const sessionById: SessionNaming = () => UNNAMED

export function sessionLines(sessions: readonly string[], say: SessionNaming): readonly string[] {
  const said = [...new Set(sessions)].map(say)
  const named = said.filter(line => line !== UNNAMED)
  const unnamed = said.length - named.length
  if (unnamed === 0) return named
  const rest = unnamed === 1 ? UNNAMED : `${unnamed} 个会话`
  return [...named, named.length === 0 || unnamed === 1 ? rest : `另外 ${rest}`]
}
export function sessionsNamed(names: ReadonlyMap<string, string>): SessionNaming {
  return session => {
    const name = names.get(session)
    return name === undefined ? sessionById(session) : `会话「${cutName(name)}」`
  }
}

export function actorText(actor: DrbActorBody, say: SessionNaming = sessionById): string {
  return actor.kind === 'person' ? '你' : `agent（${say(actor.consumer)}）`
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

const HAN = /[一-鿿]/u
const REFUSAL_WORDS: Readonly<Record<string, string>> = {
  'not-found': '找不到这份 DRB：它不在，或已删除。',
  released: '这份 DRB 已经释放，不能再经它做事。',
  'already-released': '它已经释放了。',
  'already-deleted': '它已经删除了。',
  'impact-changed': '影响变了：重新看过再确认。',
  'stale-revision': '它刚被别处改过：重新打开再改。',
  'unknown-member': '这一样成员不在了。',
  'member-not-found': '这一样成员指向的东西不在了，或你看不到它。',
  'too-many-members': '成员太多了：分一部分到另一份 DRB。',
  cycle: '这样放会绕成一个圈：去掉其中一份。',
  'unknown-kind': '这一类资源这里认不出。',
  'unknown-operation': '这一样成员做不了这件事。',
  'invalid-operation': '这一样成员做不了这件事。',
  unsupported: '这一样成员现在做不了这件事。',
  'out-of-scope': '超出了这一样成员管的范围。',
  'refused-by-tool': '被拒绝了。',
}

export function refusalText(refusal: DrbRefusalBody): string {
  if (HAN.test(refusal.reason))
    return HAN.test(refusal.next)
      ? `${refusal.reason}。下一步：${refusal.next}`
      : `${refusal.reason}。`
  return REFUSAL_WORDS[refusal.code] ?? '这次没有做成。'
}

export function unreadText(reason: string): string {
  return HAN.test(reason) ? `此刻读不到：${reason}` : '此刻读不到，稍后再试。'
}

/** What a refused read draws: the domain's reason and next step, or that it is not there. */
export function refusedText(outcome: string, body: unknown): string {
  if (outcome === 'not-found') return '找不到这份 DRB：它不在，或已删除。'
  const refusal = body as DrbRefusalBody | undefined
  return refusal?.reason === undefined ? '读不了这份 DRB。' : refusalText(refusal)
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

/** One line of the record as a person reads it; none for the call an operation led to, which is the record's own
 * bookkeeping. */
export function entryText(
  entry: DrbEntryBody,
  say: SessionNaming = sessionById,
  member: MemberNaming = memberById,
): string | null {
  const { what } = entry
  const who = actorText(entry.by, say)
  switch (what.kind) {
    case 'operation':
      return `${who}经成员${member(what.member)}发起了 ${what.operation}`
    case 'call':
      return null
    case 'no-call':
      return `有一次操作没有发出：${what.reason}`
    case 'handoff':
      return `${who}请${say(what.to)} 接手`
    case 'used':
      return `${who}让${say(what.consumer)} 用它`
    case 'left':
      return `${who}让${say(what.consumer)} 不再用它`
    case 'unsettled-at-release':
      return '释放时有一次调用结局不知道'
    default:
      return `${who}${LIFE_WORDS[what.kind]}`
  }
}
