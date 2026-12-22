import type { PointContributor } from '@omne-harness/shell-contract'
import {
  CHART_COPY,
  FactList,
  FactRow,
  formatNumber,
  formatPercent,
  StatBlock,
  UNKNOWN_TEXT,
} from '@omne-harness/ui-kit'
import type { Layouts, Position, Width } from '../model/layout.ts'
import { windowOf } from '../model/range.ts'
import {
  cacheByBucket,
  latencyByBucket,
  occupancyReading,
  tokensByBucket,
  tokensByModel,
  tokensOf,
  toolsByBucket,
  type QueryBody,
  type QueryResult,
  type SeriesData,
} from '../model/shapes.ts'
import { usageWidget, type WidgetSubject } from '../points.ts'
import { costNotes, costText, efficiencyText, secondsText, warmthText } from './amounts.ts'
import { bucketLabel, momentOf, useQuery, Waiting } from './asking.tsx'
import { Present, usePanel } from './present.tsx'
import { Signs, Spent, Where } from './questions.tsx'
import { refused, useLoaded } from './reads.ts'
import { Room, SessionSigns, SessionSpent } from './session-questions.tsx'

type Figure = Readonly<{ label: string; value: string | null; detail?: string }>

const withDetail = (detail: string | null) => (detail === null ? {} : { detail })

function warmthFigures(total: QueryResult['total']): readonly Figure[] {
  const spent = warmthText(total)
  return spent === null
    ? []
    : [
        {
          label: '缓存保温',
          value: formatNumber(total.keepAlive?.units ?? 0),
          detail: spent,
        },
      ]
}

function figuresOf(result: QueryResult, session: string | null): readonly Figure[] {
  const model = result.groups.find(cell => cell.key[0] === 'model')?.measures
  const { rates, duration } = result.total
  return [
    {
      label: '费用',
      value: costText(result.total),
      ...withDetail(
        [...(session === null ? [] : ['含它派出的子代理']), ...costNotes(result.total)].join(
          '；',
        ) || null,
      ),
    },
    {
      label: 'Token（输入与输出）',
      value:
        tokensOf(result.total) === null
          ? null
          : formatNumber(tokensOf(result.total), { compact: true }),
    },
    { label: '模型请求', value: formatNumber(model?.calls ?? 0) },
    {
      label: '缓存命中率',
      value: rates.cacheHit.kind === 'known' ? formatPercent(Number(rates.cacheHit.value)) : null,
      ...withDetail(efficiencyText(result.total)),
    },
    ...warmthFigures(result.total),
    {
      label: '首字延迟（中位）',
      value: duration.toFirstContent.p50 === null ? null : secondsText(duration.toFirstContent.p50),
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
  const loaded = useQuery(subject, windowOf(subject.range, new Date()), ['source'])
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
  const window = windowOf(subject.range, new Date())
  const loaded = useQuery(subject, window, groupBy)
  return (
    <Waiting loaded={loaded} label={label}>
      {result => (
        <Present
          shape="series"
          fallback={fallback}
          label={label}
          data={map(result, bucketLabel(window.bucket))}
        />
      )}
    </Waiting>
  )
}

function ByModel({ subject }: { readonly subject: WidgetSubject }): React.JSX.Element {
  const loaded = useQuery(subject, windowOf(subject.range, new Date()), ['source', 'model'])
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
  const reading = loaded.kind === 'ready' ? occupancyReading(loaded.value, momentOf) : null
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
const latency = series('usage.latency', '延迟', 'usage.line', 1, ['source'], latencyByBucket)
const tools = series('usage.tools', '工具执行', 'usage.stacked-bar', 1, ['source'], toolsByBucket)
const occupancy: NativeWidget = {
  id: 'usage.occupancy',
  label: '上下文',
  width: 1,
  draw: subject => <Occupancy subject={subject} />,
}

const question = (
  id: string,
  label: string,
  Card: (props: { readonly subject: WidgetSubject }) => React.JSX.Element | null,
): NativeWidget => ({ id, label, width: 3, draw: subject => <Card subject={subject} /> })
const spent = question('usage.spent', '用了多少', Spent)
const where = question('usage.where', '钱花在哪', Where)
const signs = question('usage.signs', '有没有不对劲', Signs)
const room = question('usage.room', '还能装多少', Room)
const sessionSpent = question('usage.session-spent', '这个会话用了多少', SessionSpent)
const sessionSigns = question('usage.session-signs', '快慢与失败', SessionSigns)

/** The cards of a session's side that speak of all of it: with only these laid out there is no period to choose. */
export const WHOLE_SESSION: ReadonlySet<string> = new Set(
  [room, sessionSpent, sessionSigns].map(widget => widget.id),
)

export const NATIVE_WIDGETS: Readonly<Record<Position, readonly NativeWidget[]>> = {
  tenant: [spent, where, signs, summary, tokens, byModel, cache, latency, tools],
  session: [
    room,
    sessionSpent,
    sessionSigns,
    sessionSummary,
    tokens,
    byModel,
    cache,
    latency,
    tools,
  ],
  status: [occupancy],
}

const placed = (widget: NativeWidget, width: Width = widget.width) => ({
  widget: widget.id,
  width,
  presentation: null,
})

export const MODULE_LAYOUTS: Layouts = {
  tenant: [spent, where, signs].map(widget => placed(widget)),
  session: [room, sessionSpent, sessionSigns].map(widget => placed(widget)),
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
