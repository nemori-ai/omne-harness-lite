import { UNREADABLE_TEXT, type Reading } from './reading.ts'
import type { ScheduleDetail } from './words.ts'

export type Act = 'create' | 'revise' | 'pause' | 'resume' | 'confirm' | 'withdraw'

const VERBS: Readonly<Record<Act, string>> = {
  create: '新建',
  revise: '修改',
  pause: '暂停',
  resume: '恢复',
  confirm: '确认',
  withdraw: '撤销',
}
const FAILED: Readonly<Record<Act, string>> = {
  create: '没有建成。',
  revise: '没有改成。',
  pause: '没有暂停成。',
  resume: '没有恢复成。',
  confirm: '没有确认成。',
  withdraw: '没有撤销成。',
}
export const UNKNOWN_TEXT: Readonly<Record<Act, string>> = {
  create: '不知道建没建成。',
  revise: '不知道改没改成。',
  pause: '不知道暂停成没成。',
  resume: '不知道恢复成没成。',
  confirm: '不知道确认成没成。',
  withdraw: '不知道撤销成没成。',
}
export const CHANGED_TEXT = '这份日程刚被改过。'

/** Which part of the form a refusal is about: the time it gives, or the form as a whole. */
export type Place = 'when' | 'form'
type Said = Readonly<{ text: string; place: Place }>

const CODES: Readonly<Record<string, Said>> = {
  no_future_slot: { text: '这个时刻已经过去了，换一个以后的时刻。', place: 'when' },
  unsupported_rule: { text: '这条规则用不了。', place: 'when' },
  search_limit: { text: '在能算的范围里找不到下一次。', place: 'when' },
  coverage_insufficient: { text: '日历覆盖不到接下来几次。', place: 'when' },
  invalid_timezone: { text: '你的时区设置读不懂。', place: 'form' },
  missing_environment: { text: '读不到你的时区设置。', place: 'form' },
  environment_incoherent: { text: '你的时区与日历设置对不上。', place: 'form' },
  invalid_transition: { text: '这份日程现在的状态不能这样改。', place: 'form' },
  operation_key_conflict: { text: '这一次与之前发出的对不上，关掉表单再试。', place: 'form' },
}

/** What the server said of a definition it would not take, in the place of the form it is about. */
export function refusalText(outcome: string, body: unknown, fallback: string): Said {
  const { code, reason } = (body ?? {}) as { code?: unknown; reason?: unknown }
  const known = typeof code === 'string' ? CODES[code] : undefined
  if (known !== undefined) return known
  if (outcome === 'limited') return { text: '日程已经到了上限，建不了。', place: 'form' }
  if (outcome === 'not-visible') return { text: '看不到这条日程。', place: 'form' }
  if (outcome === 'unsupported') return { text: '当前日历答不了接下来几次。', place: 'when' }
  if (typeof reason === 'string' && reason !== '')
    return { text: `服务端没有收下：${reason}`, place: 'form' }
  return { text: fallback, place: 'form' }
}

/** Where a write ends: done, with the schedule as the server now holds it; refused, said where it belongs; changed
 * since it was read; not done, so the same one may be sent again; or not known. */
export type Settled =
  | Readonly<{ kind: 'done'; detail: ScheduleDetail }>
  | Readonly<{ kind: 'told'; said: Said }>
  | Readonly<{ kind: 'changed' }>
  | Readonly<{ kind: 'not-done' }>
  | Readonly<{ kind: 'unknown' }>

export function settledOf(act: Act, reading: Reading<ScheduleDetail>): Settled {
  if (reading.kind === 'read') return { kind: 'done', detail: reading.value }
  if (reading.kind === 'reading') return { kind: 'unknown' }
  if (reading.kind === 'unreadable') {
    const { reason } = reading
    if (reason === 'denied')
      return { kind: 'told', said: { text: `你没有权限${VERBS[act]}它。`, place: 'form' } }
    if (reason === 'not-sent' || reason === 'protocol-rejected')
      return {
        kind: 'told',
        said: { text: `${VERBS[act]}没有发出：${UNREADABLE_TEXT[reason]}`, place: 'form' },
      }
    return { kind: 'unknown' }
  }
  const { outcome, body } = reading
  if (outcome === 'not-committed') return { kind: 'not-done' }
  if (
    outcome === 'conflict' &&
    (body as { code?: unknown } | undefined)?.code === 'revision_conflict'
  )
    return { kind: 'changed' }
  if (['invalid', 'unsupported', 'conflict', 'limited', 'not-visible'].includes(outcome))
    return { kind: 'told', said: refusalText(outcome, body, FAILED[act]) }
  return { kind: 'unknown' }
}
