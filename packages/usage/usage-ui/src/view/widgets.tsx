import type { PointContributor } from '@omne-harness/shell-contract'
import {
  CHART_COPY,
  FactList,
  FactRow,
  formatAmount,
  formatNumber,
  formatPercent,
  InlineNotice,
  LoadingState,
  RetryIcon,
  StatBlock,
  UNKNOWN_TEXT,
  type NoticeTone,
} from '@omne-harness/ui-kit'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import type { Layouts, Position, Width } from '../model/layout.ts'
import { windowOf, type RangeWindow } from '../model/range.ts'
import {
  cacheByBucket,
  latencyByBucket,
  occupancyReading,
  tokensByBucket,
  tokensByModel,
  toolsByBucket,
  valueOf,
  type QueryBody,
  type QueryResult,
  type SeriesData,
} from '../model/shapes.ts'
import { usageWidget, type WidgetSubject } from '../points.ts'
import { Present, usePanel } from './present.tsx'
import { refused, TENANT_UNREADABLE, useLoaded, type Loaded } from './reads.ts'

const dateOf = (at: unknown): Date => new Date(encodeInstant(at as Instant))
const dayLabel = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' })
const hourLabel = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const momentLabel = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const labelOf = (window: RangeWindow) => (start: unknown) =>
  (window.bucket === 'hour' ? hourLabel : dayLabel).format(dateOf(start))

function useQuery(subject: WidgetSubject, groupBy: QueryBody['groupBy']) {
  const { reads, tenant } = usePanel()
  const window = windowOf(subject.range, new Date())
  const shape = { session: subject.session, window, groupBy }
  const loaded = useLoaded(
    reads,
    JSON.stringify(['query', tenant, shape]),
    () => reads.query(tenant, shape),
    JSON.stringify(['query', tenant, subject.session, groupBy]),
  )
  return { loaded, window }
}

/** The tone of each reason a card could not be read; the ones that may pass by themselves can be tried again. */
const REFUSED_TONE: Readonly<Partial<Record<string, NoticeTone>>> = {
  denied: 'neutral',
  'not-found': 'neutral',
  unsupported: 'neutral',
  uncertain: 'neutral',
  'basis-unavailable': 'caution',
  unavailable: 'caution',
  limited: 'caution',
  invalid: 'danger',
  [TENANT_UNREADABLE]: 'danger',
}
const RETRIED: ReadonlySet<string> = new Set(['basis-unavailable', 'unavailable'])

function Refused({
  outcome,
  text,
}: Readonly<{ outcome: string; text: string }>): React.JSX.Element {
  const { reads } = usePanel()
  const tone = REFUSED_TONE[outcome]
  return (
    <InlineNotice
      tone={tone ?? 'danger'}
      {...(RETRIED.has(outcome)
        ? { action: { label: '重试', icon: RetryIcon, onClick: () => reads.refresh() } }
        : {})}
    >
      {text}
    </InlineNotice>
  )
}

function Waiting<T>({
  loaded,
  label,
  children,
}: {
  readonly loaded: Loaded<T>
  readonly label: string
  readonly children: (value: T) => React.ReactNode
}): React.JSX.Element {
  if (loaded.kind === 'ready') return <>{children(loaded.value)}</>
  return (
    <div className="usage-card-wait" role="group" aria-label={label}>
      <span className="usage-card-title">{label}</span>
      {loaded.kind === 'loading' ? (
        <LoadingState label={`正在读取${label}`} />
      ) : (
        <Refused outcome={loaded.outcome} text={loaded.text} />
      )}
    </div>
  )
}

/** Nothing was spent only where the usage it is reckoned on is known: with the tokens unknown, so is the cost. */
function added(a: string, b: string): string {
  const [aw = '0', af = ''] = a.split('.')
  const [bw = '0', bf = ''] = b.split('.')
  const places = Math.max(af.length, bf.length)
  const digits = String(BigInt(aw + af.padEnd(places, '0')) + BigInt(bw + bf.padEnd(places, '0')))
  if (places === 0) return digits
  const padded = digits.padStart(places + 1, '0')
  return `${padded.slice(0, -places)}.${padded.slice(-places)}`
}

const costOf = (result: QueryResult, reckoned: boolean): string | null => {
  const sums = result.total.cost.sums
    .filter(sum => sum.known !== '0' || sum.estimated !== undefined)
    .map(sum => ({ unit: sum.unit, lexeme: added(sum.known, sum.estimated ?? '0') }))
  if (sums.length > 0) return sums.map(sum => formatAmount(sum.lexeme, sum.unit)).join(' + ')
  return reckoned && result.total.cost.unknown === 0 ? formatAmount('0', 'USD') : null
}

function costNotes(cost: QueryResult['total']['cost']): readonly string[] {
  const estimated = cost.estimated ?? 0
  const guessed = cost.sums.flatMap(sum =>
    sum.estimated === undefined ? [] : [formatAmount(sum.estimated, sum.unit)],
  )
  const blind = cost.unknown - estimated
  return [
    ...(estimated > 0 ? [`其中估算 ${guessed.join(' + ')}（${estimated} 笔，按公布单价）`] : []),
    ...(blind > 0 ? [`${blind} 笔费用不知道`] : []),
  ]
}

type Figure = Readonly<{ label: string; value: string | null; detail?: string }>

const LOST: readonly (readonly [keyof NonNullable<QueryResult['total']['cacheLost']>, string])[] = [
  ['declared', '有原因的变化'],
  ['expired', '过期'],
  ['upstream', '上游'],
  ['unexplained', '没有原因'],
]

/** Under the hit rate: the share of what should have been read that was, and what was not, by cause. */
function efficiencyOf(total: QueryResult['total']): string | null {
  const efficiency = total.rates.cacheEfficiency
  if (efficiency?.kind !== 'known') return null
  const lost = LOST.flatMap(([cause, label]) => {
    const tokens = Number(total.cacheLost?.[cause] ?? '0')
    return tokens > 0 ? [`${label} ${formatNumber(tokens, { compact: true })}`] : []
  })
  const line = `命中效率 ${formatPercent(Number(efficiency.value))}`
  return lost.length === 0 ? line : `${line}；没读到：${lost.join('、')}`
}

const withDetail = (detail: string | null) => (detail === null ? {} : { detail })

function warmthFigures(total: QueryResult['total']): readonly Figure[] {
  const kept = total.keepAlive
  if (kept === undefined || kept.units === 0) return []
  const spent = kept.cost.filter(sum => sum.known !== '0')
  const read = `读回 ${formatNumber(Number(kept.read), { compact: true })} token`
  const cost = spent.map(sum => formatAmount(sum.known, sum.unit)).join(' + ')
  return [
    {
      label: '缓存保温',
      value: formatNumber(kept.units),
      detail: cost === '' ? read : `${read}，${cost}`,
    },
  ]
}

function figuresOf(result: QueryResult, session: string | null): readonly Figure[] {
  const model = result.groups.find(cell => cell.key[0] === 'model')?.measures
  const { tokens, rates, duration, cost } = result.total
  const total = [tokens.input, tokens.output].map(valueOf)
  const reckoned = total.some(part => part !== null)
  return [
    {
      label: '费用',
      value: costOf(result, reckoned),
      ...withDetail(
        [...(session === null ? [] : ['含它派出的子代理']), ...costNotes(cost)].join('；') || null,
      ),
    },
    {
      label: 'Token（输入与输出）',
      value: !reckoned
        ? null
        : formatNumber(
            total.reduce<number>((sum, part) => sum + (part ?? 0), 0),
            { compact: true },
          ),
    },
    { label: '模型请求', value: formatNumber(model?.calls ?? 0) },
    {
      label: '缓存命中率',
      value: rates.cacheHit.kind === 'known' ? formatPercent(Number(rates.cacheHit.value)) : null,
      ...withDetail(efficiencyOf(result.total)),
    },
    ...warmthFigures(result.total),
    {
      label: '首字延迟（中位）',
      value:
        duration.toFirstContent.p50 === null
          ? null
          : `${formatNumber(duration.toFirstContent.p50)} 毫秒`,
    },
  ]
}

/** On the page, a row of figures. */
const figureRow = (figures: readonly Figure[]): React.JSX.Element => (
  <div className="usage-summary" role="group" aria-label="概览">
    {figures.map(({ label, value, detail }) => (
      <StatBlock
        key={label}
        label={label}
        value={value}
        {...(detail === undefined ? {} : { detail })}
      />
    ))}
  </div>
)

/** In a session's side, a table of facts on the page's own ground. */
const factTable = (figures: readonly Figure[]): React.JSX.Element => (
  <FactList className="usage-facts" aria-label="概览">
    {figures.map(({ label, value, detail }) => (
      <FactRow key={label} term={label}>
        {value ?? <span aria-label={CHART_COPY.unknownValue}>{UNKNOWN_TEXT}</span>}
        {detail === undefined ? null : <span className="usage-fact-detail">{detail}</span>}
      </FactRow>
    ))}
  </FactList>
)

function Summary({
  subject,
  draw,
}: {
  readonly subject: WidgetSubject
  readonly draw: (figures: readonly Figure[]) => React.JSX.Element
}): React.JSX.Element {
  const { loaded } = useQuery(subject, ['source'])
  return (
    <Waiting loaded={loaded} label="概览">
      {result => draw(figuresOf(result, subject.session))}
    </Waiting>
  )
}

function SeriesCard({
  subject,
  label,
  fallback,
  groupBy,
  map,
}: {
  readonly subject: WidgetSubject
  readonly label: string
  readonly fallback: string
  readonly groupBy: QueryBody['groupBy']
  readonly map: (result: QueryResult, labelOf: (start: unknown) => string) => SeriesData
}): React.JSX.Element {
  const { loaded, window } = useQuery(subject, groupBy)
  return (
    <Waiting loaded={loaded} label={label}>
      {result => (
        <Present
          shape="series"
          fallback={fallback}
          label={label}
          data={map(result, labelOf(window))}
        />
      )}
    </Waiting>
  )
}

function ByModel({ subject }: { readonly subject: WidgetSubject }): React.JSX.Element {
  const { loaded } = useQuery(subject, ['model'])
  return (
    <Waiting loaded={loaded} label="按模型的 token">
      {result => (
        <Present
          shape="breakdown"
          fallback="usage.share-bar"
          label="按模型的 token"
          data={tokensByModel(result)}
        />
      )}
    </Waiting>
  )
}

/** Only what is known is drawn: a read on its way, a refused read and an occupancy with no figure draw nothing. */
function Occupancy({ subject }: { readonly subject: WidgetSubject }): React.JSX.Element | null {
  const { reads, tenant } = usePanel()
  const session = subject.session
  const loaded = useLoaded(reads, JSON.stringify(['occupancy', tenant, session]), () =>
    session === null ? Promise.resolve(refused('not-found')) : reads.occupancy(tenant, session),
  )
  const reading =
    loaded.kind === 'ready'
      ? occupancyReading(loaded.value, at => momentLabel.format(dateOf(at)))
      : null
  return reading === null ? null : (
    <Present shape="reading" fallback="usage.ring" label="上下文" data={reading} />
  )
}

type NativeWidget = Readonly<{
  id: string
  label: string
  width: Width
  draw: (subject: WidgetSubject) => React.JSX.Element | null
}>

const summary: NativeWidget = {
  id: 'usage.summary',
  label: '概览',
  width: 3,
  draw: subject => <Summary subject={subject} draw={figureRow} />,
}
const sessionSummary: NativeWidget = {
  ...summary,
  draw: subject => <Summary subject={subject} draw={factTable} />,
}
const series = (
  id: string,
  label: string,
  fallback: string,
  width: Width,
  groupBy: QueryBody['groupBy'],
  map: (result: QueryResult, labelOf: (start: unknown) => string) => SeriesData,
): NativeWidget => ({
  id,
  label,
  width,
  draw: subject => (
    <SeriesCard subject={subject} label={label} fallback={fallback} groupBy={groupBy} map={map} />
  ),
})
const tokens = series('usage.tokens', '按时间的 token', 'usage.stacked-bar', 2, [], tokensByBucket)
const byModel: NativeWidget = {
  id: 'usage.by-model',
  label: '按模型的 token',
  width: 1,
  draw: subject => <ByModel subject={subject} />,
}
const cache = series('usage.cache', '缓存读写', 'usage.line', 1, [], cacheByBucket)
const latency = series('usage.latency', '延迟', 'usage.line', 1, [], latencyByBucket)
const tools = series('usage.tools', '工具执行', 'usage.stacked-bar', 1, ['source'], toolsByBucket)
const occupancy: NativeWidget = {
  id: 'usage.occupancy',
  label: '上下文',
  width: 1,
  draw: subject => <Occupancy subject={subject} />,
}

export const NATIVE_WIDGETS: Readonly<Record<Position, readonly NativeWidget[]>> = {
  tenant: [summary, tokens, byModel, cache, latency, tools],
  session: [sessionSummary, tokens, byModel, cache, latency, tools],
  status: [occupancy],
}

const placed = (widget: NativeWidget, width: Width = widget.width) => ({
  widget: widget.id,
  width,
  presentation: null,
})

export const MODULE_LAYOUTS: Layouts = {
  tenant: [summary, tokens, byModel, cache, latency, tools].map(widget => placed(widget)),
  session: [summary, tokens, byModel].map(widget => placed(widget, 3)),
  status: [placed(occupancy)],
}

export function contributeWidgets(shell: PointContributor): void {
  for (const [position, widgets] of Object.entries(NATIVE_WIDGETS))
    widgets.forEach((widget, order) =>
      usageWidget.contribute(shell, position, {
        id: widget.id,
        order,
        label: widget.label,
        render: ({ subject }) => widget.draw(subject),
      }),
    )
}
