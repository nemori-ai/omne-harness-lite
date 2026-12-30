import type { StateLabel, Tone } from '@omne-harness/ui-kit'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import { sessionText, type Succeeded } from './words.ts'

export type HistoryRow = Succeeded<'list-jobs'>['items'][number]
export type SlotRow = Extract<HistoryRow, { kind: 'slot' }>
export type LapseRow = Extract<HistoryRow, { kind: 'lapse' }>
export type DirectRow = Extract<HistoryRow, { kind: 'direct' }>
export type JobDetail = Succeeded<'read-job'>
export type JobCard = NonNullable<SlotRow['job']>

/** A word of the page, or a state the kit's table names, which reaches the page only through `StateWord`. */
export type Word = Readonly<
  { tone: Extract<Tone, 'neutral' | 'good' | 'caution' | 'danger'> } & (
    | { word: string; state?: never }
    | { state: Extract<StateLabel, 'failed' | 'cancelled'>; word?: never }
  )
>

/** Where a Job stands in the words of the schedule page; none for one that succeeded, the expected end. */
export function jobWord(
  job: Pick<JobCard, 'state' | 'outcome' | 'stop' | 'reason'>,
): Word | undefined {
  if (job.state === 'concluded') {
    if (job.outcome === 'succeeded') return undefined
    if (job.outcome === 'cancelled') return { state: 'cancelled', tone: 'neutral' }
    return { state: 'failed', tone: 'danger' }
  }
  if (job.stop === 'unknown') return { word: '不知道停没停', tone: 'neutral' }
  if (job.stop !== 'none') return { word: '正在停下', tone: 'neutral' }
  if (job.state === 'waiting')
    return { word: job.reason === 'session-busy' ? '等会话空' : '等前一次', tone: 'neutral' }
  if (job.state === 'running') return { word: '执行中', tone: 'neutral' }
  if (job.state === 'blocked') return { word: '暂时受阻', tone: 'caution' }
  return { word: '待开始', tone: 'neutral' }
}

/** A slot the dispatcher disposed without a Job: skipped for an earlier run, missed, or refused. */
export function slotWord(row: SlotRow): Word | undefined {
  if (row.job !== null) return jobWord(row.job)
  if (row.disposition === 'skipped') return { word: '已跳过', tone: 'neutral' }
  if (row.disposition === 'rejected') return { word: '被拒绝', tone: 'danger' }
  return { word: '错过', tone: 'neutral' }
}

const ms = (at: Instant) => Date.parse(encodeInstant(at))

export function spanText(from: number, to: number): string {
  const minutes = Math.floor(Math.max(0, to - from) / 60_000)
  if (minutes < 1) return '不到一分钟'
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`
}

const SLOT_REASONS: Readonly<Record<string, string>> = {
  overlap: '上一次还没结束',
  'reminder-window': '过了提醒的时间',
  'owner-not-member': '建它的人已不是成员',
}

const INTERRUPTED = 'interrupted'

/** The one-sentence fact of a row that happened: how long it has run or took, caught up, or why it was not done. */
export function slotFact(row: SlotRow, now: number): string {
  return row.job === null ? (SLOT_REASONS[row.reason] ?? '') : jobFact(row.job, now)
}

export const directFact = (row: DirectRow, now: number): string => jobFact(row.job, now)

export function jobFact(job: JobCard, now: number): string {
  const caughtUp = job.origin === 'catchUp' ? '补跑' : undefined
  const ran =
    job.reason === INTERRUPTED
      ? '服务停了，被中断'
      : job.startedAt === null
        ? undefined
        : job.endedAt === null
          ? `已跑 ${spanText(ms(job.startedAt), now)}`
          : `用时 ${spanText(ms(job.startedAt), ms(job.endedAt))}`
  return [caughtUp, ran].filter(part => part !== undefined).join(' · ')
}

const CAUSES: Readonly<Record<string, string>> = {
  stopped: '服务停着时',
  paused: '暂停期间',
  recovered: '受阻期间',
  takeover: '交接期间',
  enabled: '生效之前',
  resumed: '暂停期间',
}
const POLICIES: Readonly<Record<string, string>> = {
  'catch-up-none': '设的是不补',
  'catch-up-latest': '只补最近的',
  'over-budget': '错过的太多',
}

export function lapseText(row: LapseRow): string {
  const when = CAUSES[row.cause] ?? '这段时间'
  const why = POLICIES[row.reason]
  const missed = (count: string) => `${when}错过${count}${why === undefined ? '' : `（${why}）`}`
  if (row.count === null) return missed('的都没有补')
  if (row.count > 0) return missed(` ${row.count} 次`)
  if (row.selected > 0) return `${when}错过的 ${row.selected} 次都补了`
  return `${when}没有到点的`
}

export const ORIGIN_WORDS: Readonly<Record<'human' | 'agent' | 'system', string>> = {
  human: '你发起的',
  agent: 'agent 发起的',
  system: '系统发起的',
}

/** Why a schedule cannot run now, and what lets it run again. */
export function blockedText(reasons: readonly string[]): string {
  const said = reasons.map(reason => {
    if (reason === 'carrier-missing:notification') return '它要发通知，通知现在用不了'
    if (reason === 'carrier-missing:aims') return '现在没有能给它设目的的能力'
    const program = /^carrier-missing:program:(.+)$/.exec(reason)
    if (program !== null) return `它要跑的程序「${program[1]}」现在不在`
    if (reason.startsWith('carrier-missing:')) return '现在没有能做这件事的地方'
    return '它暂时不能运行'
  })
  return `${[...new Set(said)].join('；')}。恢复之后，受阻期间的几次算作错过。`
}

type Tree =
  | Readonly<{ kind: 'null' }>
  | Readonly<{ kind: 'boolean'; value: boolean }>
  | Readonly<{ kind: 'number'; lexeme: string }>
  | Readonly<{ kind: 'string'; value: string }>
  | Readonly<{ kind: 'array'; items: readonly Tree[] }>
  | Readonly<{ kind: 'object'; entries: readonly Readonly<{ key: string; value: Tree }>[] }>

export function plainOf(tree: unknown): unknown {
  const value = tree as Tree
  switch (value.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return value.value
    case 'number':
      return Number(value.lexeme)
    case 'array':
      return value.items.map(plainOf)
    case 'object':
      return Object.fromEntries(value.entries.map(entry => [entry.key, plainOf(entry.value)]))
  }
}

export function requirementText(tree: unknown): string {
  const work = plainOf(tree) as {
    kind?: string
    programRef?: string
    input?: unknown
    instruction?: { purpose?: string }
  } | null
  if (work?.kind === 'program') return `运行程序「${work.programRef ?? ''}」`
  if (work?.kind === 'agent') return work.instruction?.purpose ?? ''
  return ''
}

const ENDED: Readonly<Record<string, string>> = {
  unattainable: '目标无法达成',
  stalled: '目标停滞了',
  'judge-unavailable': '没能判断目标达没达成',
  aborted: '中途停了',
  'aborted:kept-breaking': '接连中断，停下了',
  'aborted:unit-paused': '接连让服务进程意外退出，停下了',
  'aborted:cannot-fit': '上下文装不进这个型号，停下了',
  'aborted:handoffs-spent': '交接次数用完，停下了',
  'aborted:model-refused': '型号拒绝了请求，停下了',
  'aborted:extension-stop': '一个拓展件叫停了它',
  cancelled: '被取消了',
}
/** A program ends with a number, a goal by the exit it was written with. */
function endedText(outcome: string): string | undefined {
  if (outcome === 'exit:0') return undefined
  const [, by] = /^exit:(.+)$/u.exec(outcome) ?? []
  if (by === undefined) return ENDED[outcome]
  return /^-?\d+$/u.test(by) ? `退出码 ${by}` : `照退出 ${by} 收场`
}

/** Where a Job is carried out, and how its goal ended when not as asked; undefined while nothing carries it. */
export function carriedText(where: JobDetail['where'], title?: string | null): string | undefined {
  if (where === null) return undefined
  if (where.kind === 'program') return `程序「${where.program}」`
  const session = sessionText(title)
  const ended = where.account?.outcome == null ? undefined : endedText(where.account.outcome)
  return ended === undefined ? session : `${session}；${ended}`
}
