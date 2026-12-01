import type { TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { plainOf } from './jobs.ts'
import { UNREADABLE_TEXT, type Answer, type Reading } from './reading.ts'
import type { ScheduleCard, Succeeded } from './words.ts'

type Client = ClientOf<ScheduleProtocol>
export type Catalog = Succeeded<'list-features'>
export type Feature = Catalog['items'][number]
type Parameter = Feature['parameters'][number]
type Subscription = NonNullable<ScheduleCard['subscription']>
export type Parameters = Subscription['parameters']
/** What a form holds for each parameter: the text of a string or a number, the state of a boolean. */
export type Filled = Readonly<Record<string, string | boolean>>

const SUBSCRIPTIONS_PAGE = 100

/** The schedules now in effect or paused that a subscription made; any page that cannot be read is the answer. */
export async function readSubscriptions(
  client: Client,
  tenant: TenantId,
  signal: AbortSignal,
): Promise<Answer> {
  const made: ScheduleCard[] = []
  let cursor: string | null = null
  do {
    const page = await client['list-schedules'](
      { tenant, control: null, terminal: false, cursor, limit: SUBSCRIPTIONS_PAGE },
      { signal },
    )
    if (page.outcome !== 'succeeded') return page
    made.push(...page.body.items.filter(card => card.subscription !== undefined))
    cursor = page.body.next
  } while (cursor !== null)
  return { outcome: 'succeeded', body: made }
}

type Plain = string | number | boolean

function plainValue(tree: unknown): Plain | undefined {
  const value = plainOf(tree)
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : undefined
}

/** Each parameter as a subscription holds it, the default for one it does not name. */
export function valuesOf(feature: Feature, parameters?: Parameters): ReadonlyMap<string, Plain> {
  const held = new Map(parameters?.entries.map(entry => [entry.key, entry.value]) ?? [])
  return new Map(
    feature.parameters.flatMap(parameter => {
      const value = plainValue(held.get(parameter.name) ?? parameter.default)
      return value === undefined ? [] : [[parameter.name, value] as const]
    }),
  )
}

export function valueText(value: Plain): string {
  if (typeof value === 'boolean') return value ? '是' : '否'
  return value === '' ? '空' : String(value)
}

export function filledOf(feature: Feature, parameters?: Parameters): Filled {
  const values = valuesOf(feature, parameters)
  return Object.fromEntries(
    feature.parameters.map(parameter => {
      const value = values.get(parameter.name)
      return [
        parameter.name,
        parameter.kind === 'boolean' ? value === true : value === undefined ? '' : String(value),
      ]
    }),
  )
}

function leafOf(parameter: Parameter, filled: string | boolean | undefined) {
  if (parameter.kind === 'boolean') return { kind: 'boolean', value: filled === true } as const
  const text = typeof filled === 'string' ? filled : ''
  if (parameter.kind === 'string') return { kind: 'string', value: text } as const
  const number = text.trim() === '' ? Number.NaN : Number(text)
  return Number.isFinite(number) ? ({ kind: 'number', lexeme: String(number) } as const) : undefined
}

/** The parameters a form sends, in the order the feature declares them; a number field that is not one is named. */
export function parametersOf(
  feature: Feature,
  filled: Filled,
): Readonly<{ parameters: Parameters }> | Readonly<{ wrong: string }> {
  const entries = []
  for (const parameter of feature.parameters) {
    const value = leafOf(parameter, filled[parameter.name])
    if (value === undefined) return { wrong: `「${parameter.title}」要填一个数。` }
    entries.push({ key: parameter.name, value })
  }
  return { parameters: { kind: 'object', entries } }
}

const UNITS = [
  [3_600_000, '小时'],
  [60_000, '分钟'],
  [1_000, '秒'],
] as const

export function delayText(ms: number): string {
  let rest = Math.max(0, ms)
  const parts: string[] = []
  for (const [size, unit] of UNITS) {
    const count = Math.floor(rest / size)
    rest -= count * size
    if (count > 0) parts.push(`${count} ${unit}`)
  }
  return parts.length === 0 ? '不到 1 秒' : parts.join(' ')
}

/** How much later than planned a staggered time is due; nothing when it is due as planned. */
export function dueText(offsetMs: number): string | undefined {
  return offsetMs > 0 ? `实际晚 ${delayText(offsetMs)}到期` : undefined
}

export type Act = 'subscribe' | 'change' | 'cancel'

const VERBS: Readonly<Record<Act, string>> = {
  subscribe: '订阅',
  change: '改参数',
  cancel: '取消订阅',
}
const FAILED: Readonly<Record<Act, string>> = {
  subscribe: '没有订上。',
  change: '参数没有改成。',
  cancel: '没有取消成。',
}
export const UNKNOWN_TEXT: Readonly<Record<Act, string>> = {
  subscribe: '不知道订没订上。',
  change: '不知道参数改没改成。',
  cancel: '不知道取消成没成。',
}
const CODES: Readonly<Record<string, string>> = {
  unknown_feature: '这一项系统功能已经不在了。',
  not_controllable: '这一项由系统安排，不能自己订。',
  invalid_parameters: '参数不合这一项的要求。',
  already_subscribed: '已经订过这一项了。',
  feature_unavailable: '这一项现在用不了。',
  revision_conflict: '这份订阅刚在别处改过，看一眼再试。',
  invalid_transition: '这份订阅已经结束了。',
}

/** Where a write ends: done; refused, said by its reason; not done, so the same one may be asked again; or not known. */
export type Settled =
  | Readonly<{ kind: 'done'; card: ScheduleCard }>
  | Readonly<{ kind: 'told'; text: string }>
  | Readonly<{ kind: 'not-done' }>
  | Readonly<{ kind: 'unknown' }>

export function settledOf(act: Act, reading: Reading<ScheduleCard>): Settled {
  if (reading.kind === 'read') return { kind: 'done', card: reading.value }
  if (reading.kind === 'reading') return { kind: 'unknown' }
  if (reading.kind === 'unreadable') {
    if (reading.reason === 'denied') return { kind: 'told', text: `你没有权限${VERBS[act]}。` }
    if (reading.reason === 'not-sent' || reading.reason === 'protocol-rejected')
      return { kind: 'told', text: `${VERBS[act]}没有发出：${UNREADABLE_TEXT[reading.reason]}` }
    return { kind: 'unknown' }
  }
  const { outcome, body } = reading
  if (outcome === 'not-committed') return { kind: 'not-done' }
  if (outcome === 'not-visible') return { kind: 'told', text: '看不到这份订阅。' }
  if (outcome === 'limited') return { kind: 'told', text: '日程已经到了上限，订不了。' }
  if (outcome === 'invalid' || outcome === 'unsupported' || outcome === 'conflict') {
    const code = (body as { code?: unknown } | undefined)?.code
    return {
      kind: 'told',
      text: (typeof code === 'string' ? CODES[code] : undefined) ?? FAILED[act],
    }
  }
  return { kind: 'unknown' }
}
