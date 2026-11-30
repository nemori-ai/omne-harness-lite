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

export function actorText(actor: DrbActorBody): string {
  return actor.kind === 'person' ? '人' : `agent（会话 ${actor.consumer}）`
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

export function entryText(entry: DrbEntryBody): string {
  const { what } = entry
  const who = actorText(entry.by)
  switch (what.kind) {
    case 'operation':
      return `${who}经成员 ${what.member.join('/')} 做了 ${what.operation}`
    case 'call':
      return `第 ${String(what.of)} 条的调用是 ${what.call}`
    case 'no-call':
      return `第 ${String(what.of)} 条没有发出：${what.reason}`
    case 'handoff':
      return `${who}请会话 ${what.to} 接手`
    case 'used':
      return `${who}让会话 ${what.consumer} 用它`
    case 'left':
      return `${who}让会话 ${what.consumer} 不再用它`
    case 'unsettled-at-release':
      return `调用 ${what.call} 在释放时结局不知道`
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
