/** The name of the official strategy kind, as a client names it in `set-strategy`. */
export const TIERED_STRATEGY_KIND = 'notification.tiered'
/** The name of the batch every notification falls into unless it is assigned to another: the beat. */
export const TIERED_BEAT_BATCH = 'beat'

export type TieredSchedule =
  | Readonly<{ kind: 'every'; minutes: number }>
  | Readonly<{ kind: 'weekly'; weekdays: readonly number[]; times: readonly string[] }>
  | Readonly<{ kind: 'none' }>
export type TieredScope =
  | Readonly<{ kind: 'all' }>
  | Readonly<{ kind: 'subject'; equals: string }>
  | Readonly<{ kind: 'subject-prefix'; prefix: string }>

/** The params of the official kind as plain data: what a client reads from `read-strategy` and gives back to `set-strategy`. */
export type TieredParamsBody = Readonly<{
  strong: Readonly<{ kind: 'now' }> | Readonly<{ kind: 'batch'; batch: string }>
  batches: readonly Readonly<{ name: string; schedule: TieredSchedule; boundMs: number }>[]
  assign: readonly Readonly<{
    source: string
    type: string | null
    scope: TieredScope | null
    batch: string
  }>[]
  quiet: readonly Readonly<{
    weekdays: readonly number[]
    from: string
    to: string
    breakthrough: Readonly<{
      named: boolean
      types: readonly Readonly<{ source: string; type: string }>[]
    }>
  }>[]
  holdWhenBusy: boolean
  rate: Readonly<{ windowMs: number; max: number }> | null
  remind: Readonly<{ afterMs: number }> | null
  debounceMs: number
}>

type Fields = Readonly<Record<string, unknown>>
const fields = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null
const text = (value: unknown): value is string => typeof value === 'string' && value !== ''
const count = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0
const listOf = (value: unknown, each: (item: unknown) => boolean) =>
  Array.isArray(value) && value.every(each)
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/u
const time = (value: unknown) => typeof value === 'string' && TIME.test(value)
const weekdays = (value: unknown) =>
  listOf(value, day => count(day) && Number(day) <= 6) && (value as unknown[]).length > 0

function schedule(value: unknown): boolean {
  const given = fields(value)
  if (given === null) return false
  if (given['kind'] === 'none') return true
  if (given['kind'] === 'every') return count(given['minutes']) && Number(given['minutes']) > 0
  return given['kind'] === 'weekly' && weekdays(given['weekdays']) && listOf(given['times'], time)
}

function scope(value: unknown): boolean {
  if (value === null) return true
  const given = fields(value)
  if (given === null) return false
  if (given['kind'] === 'all') return true
  if (given['kind'] === 'subject') return text(given['equals'])
  return given['kind'] === 'subject-prefix' && text(given['prefix'])
}

const strong = (value: unknown) => {
  const given = fields(value)
  return given?.['kind'] === 'now' || (given?.['kind'] === 'batch' && text(given['batch']))
}
const batch = (value: unknown) => {
  const given = fields(value)
  return (
    given !== null && text(given['name']) && schedule(given['schedule']) && count(given['boundMs'])
  )
}
const assigned = (value: unknown) => {
  const given = fields(value)
  return (
    given !== null &&
    text(given['source']) &&
    (given['type'] === null || text(given['type'])) &&
    scope(given['scope']) &&
    text(given['batch'])
  )
}
const breaking = (value: unknown) => {
  const given = fields(value)
  const typed = (item: unknown) => text(fields(item)?.['source']) && text(fields(item)?.['type'])
  return given !== null && typeof given['named'] === 'boolean' && listOf(given['types'], typed)
}
const quiet = (value: unknown) => {
  const given = fields(value)
  return (
    given !== null &&
    weekdays(given['weekdays']) &&
    time(given['from']) &&
    time(given['to']) &&
    breaking(given['breakthrough'])
  )
}
const windowed = (value: unknown) => {
  const given = fields(value)
  return value === null || (given !== null && count(given['windowMs']) && count(given['max']))
}

/** Whether a plain value has the shape of the official kind's params. The kind itself judges whether they are usable. */
export function isTieredParams(value: unknown): value is TieredParamsBody {
  const given = fields(value)
  if (given === null) return false
  const again = given['remind']
  return (
    strong(given['strong']) &&
    listOf(given['batches'], batch) &&
    listOf(given['assign'], assigned) &&
    listOf(given['quiet'], quiet) &&
    typeof given['holdWhenBusy'] === 'boolean' &&
    windowed(given['rate']) &&
    (again === null || count(fields(again)?.['afterMs'])) &&
    count(given['debounceMs'])
  )
}
