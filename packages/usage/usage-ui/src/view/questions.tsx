import {
  ChartSwatch,
  ChoiceList,
  ChoiceRow,
  EmptyState,
  FactList,
  FactRow,
  formatAmount,
  formatNumber,
  formatPercent,
  OverviewIcon,
  Segmented,
  ShareLine,
  ShareList,
  SpreadBar,
  StackedBarChart,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  UNKNOWN_TEXT,
} from '@omne-harness/ui-kit'
import { useState } from 'react'
import {
  amountOf,
  COLOURED,
  costAgainst,
  linesOf,
  MEASURES,
  ofSource,
  shareOf,
  SPLITS,
  trendOf,
  unitOf,
  type Against,
  type Line,
  type Measure,
  type Split,
} from '../model/figures.ts'
import { beforeOf, RANGE_LABELS, windowOf, type RangeChoice } from '../model/range.ts'
import { tokensOf, type Measures, type QueryResult } from '../model/shapes.ts'
import type { WidgetSubject } from '../points.ts'
import { costText, lostParts, secondsText, warmthText } from './amounts.ts'
import { bucketLabel, useQuery, Waiting } from './asking.tsx'
import { causeName, SPLIT_LABELS, splitName } from './names.ts'

const SPLIT_BY = {
  model: ['source', 'model'],
  purpose: ['source', 'purpose'],
  provider: ['source', 'provider'],
  tool: ['source', 'tool'],
} as const

const MEASURE_LABELS: Readonly<Record<Measure, string>> = {
  cost: '费用',
  tokens: 'Token（不含缓存）',
  calls: '模型请求',
  tools: '工具执行',
}

const compact = (value: number | null): string => formatNumber(value, { compact: true })

const beforeName = (range: RangeChoice): string =>
  range === 'today' ? '昨天' : `再往前 ${RANGE_LABELS[range]}`

function againstText(against: Against | null, range: RangeChoice): string | null {
  if (against === null) return null
  const before = beforeName(range)
  switch (against.kind) {
    case 'nothing-before':
      return `${before}没有记录。`
    case 'same':
      return `和${before}一样多。`
    default:
      return `比${before}${against.kind === 'more' ? '多' : '少'} ${formatAmount(against.by, against.unit)}。`
  }
}

const NONE_TEXT: Readonly<Record<RangeChoice, string>> = {
  today: '今天还没有模型请求。',
  week: '这 7 天没有模型请求。',
  month: '这 30 天没有模型请求。',
  quarter: '这 90 天没有模型请求。',
}

function amountText(result: QueryResult, measure: Measure): string {
  if (measure === 'cost') return costText(result.total) ?? UNKNOWN_TEXT
  return compact(amountOf(result.groups, measure, unitOf(result.total)))
}

/** How much was used: the cost in one line, against the stretch before, and the four measures that draw the trend. */
export function Spent({ subject }: { readonly subject: WidgetSubject }): React.JSX.Element {
  const [measure, setMeasure] = useState<Measure>('cost')
  const { range } = subject
  const now = new Date()
  const window = windowOf(range, now)
  const own = useQuery(subject, window, SPLIT_BY.model)
  const before = useQuery(subject, beforeOf(range, now), ['source'], { settled: true })
  return (
    <Waiting loaded={own} label="用了多少">
      {result =>
        result.total.units === 0 ? (
          <EmptyState
            icon={OverviewIcon}
            title={NONE_TEXT[range]}
            hint="发出第一次请求后，用了多少、花在哪会写在这里。换一段更长的时间，也许有。"
          />
        ) : (
          <div className="usage-spent">
            <div className="usage-spent-said">
              <span className="usage-term">
                {range === 'today' ? '今天的费用' : `近 ${RANGE_LABELS[range]}的费用`}
              </span>
              <strong className="usage-total">{costText(result.total) ?? UNKNOWN_TEXT}</strong>
              <p className="usage-note">
                {before.kind === 'ready'
                  ? againstText(costAgainst(result.total, before.value.total), range)
                  : null}
                {result.total.cost.unknown > 0
                  ? `另有 ${formatNumber(result.total.cost.unknown)} 笔费用不知道。`
                  : null}
              </p>
              <ChoiceList
                label="看哪个数"
                className="usage-measures"
                value={measure}
                onValueChange={value => setMeasure(value as Measure)}
              >
                {MEASURES.map(item => (
                  <ChoiceRow
                    key={item}
                    value={item}
                    label={
                      <span className="usage-measure">
                        {MEASURE_LABELS[item]}
                        <b>{amountText(result, item)}</b>
                      </span>
                    }
                  />
                ))}
              </ChoiceList>
            </div>
            <StackedBarChart
              label={`${MEASURE_LABELS[measure]}的走势`}
              {...trendOf(
                result,
                measure,
                {
                  of: bucketLabel(window.bucket),
                  name: name => splitName('model', name),
                  split: 'model',
                },
                before.kind === 'ready' ? before.value : undefined,
              )}
              {...(before.kind === 'ready'
                ? {
                    mark:
                      range === 'today'
                        ? '横线：昨天的同一时刻'
                        : `横线：${beforeName(range)}的同一天`,
                  }
                : {})}
              {...(measure === 'cost' ? {} : { format: compact })}
            />
          </div>
        )
      }
    </Waiting>
  )
}

const COLUMNS: Readonly<Record<'requests' | 'runs', readonly string[]>> = {
  requests: ['费用', '占比', 'Token', '请求', '命中率', '首字'],
  runs: ['次数', '没成的', '一半比它快'],
}

const failedOf = (measures: Measures): number =>
  measures.failed.reduce((sum, item) => sum + item.count, 0)

function SplitRow({
  line,
  split,
  result,
  index,
}: {
  readonly line: Line
  readonly split: Split
  readonly result: QueryResult
  readonly index: number
}) {
  const { measures } = line
  const { cacheHit } = measures.rates
  const share = shareOf(line, result)
  const unit = unitOf(result.total)
  return (
    <TableRow data-unnamed={line.name === null || undefined}>
      <TableCell className="usage-split-name">
        <ChartSwatch index={Math.min(index, COLOURED)} />
        {splitName(split, line.name)}
      </TableCell>
      {split === 'tool' ? (
        <>
          <TableCell>{formatNumber(measures.calls)}</TableCell>
          <TableCell>
            {failedOf(measures) === 0 ? '没有' : formatNumber(failedOf(measures))}
          </TableCell>
          <TableCell>{secondsText(measures.duration.whole.p50)}</TableCell>
        </>
      ) : (
        <>
          <TableCell>{costText(measures, unit) ?? UNKNOWN_TEXT}</TableCell>
          <TableCell>
            {share === null ? (
              UNKNOWN_TEXT
            ) : (
              <ShareLine index={Math.min(index, COLOURED)} share={share} />
            )}
          </TableCell>
          <TableCell>{compact(tokensOf(measures))}</TableCell>
          <TableCell>{formatNumber(measures.calls)}</TableCell>
          <TableCell>
            {cacheHit.kind === 'known' ? formatPercent(Number(cacheHit.value)) : UNKNOWN_TEXT}
          </TableCell>
          <TableCell>{secondsText(measures.duration.toFirstContent.p50)}</TableCell>
        </>
      )}
    </TableRow>
  )
}

const SPLIT_OPTIONS = SPLITS.map(value => ({ value, label: SPLIT_LABELS[value] }))

/** Where the money went: one table, split the way the person asks; the colours are the trend's. */
export function Where({ subject }: { readonly subject: WidgetSubject }): React.JSX.Element | null {
  const [split, setSplit] = useState<Split>('model')
  const loaded = useQuery(subject, windowOf(subject.range, new Date()), SPLIT_BY[split])
  if (loaded.kind === 'ready' && loaded.value.total.units === 0) return null
  return (
    <section aria-labelledby="usage-where">
      <header className="usage-section-head">
        <h2 id="usage-where">钱花在哪</h2>
        <Segmented
          label="按什么分"
          value={split}
          onValueChange={setSplit}
          options={SPLIT_OPTIONS}
        />
      </header>
      <Waiting loaded={loaded} label={SPLIT_LABELS[split]}>
        {result => (
          <Table className="usage-split" data-split={split}>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <span className="sr-only">{SPLIT_LABELS[split]}</span>
                </TableHead>
                {COLUMNS[split === 'tool' ? 'runs' : 'requests'].map(column => (
                  <TableHead key={column}>
                    {column === '费用' ? `费用 ${unitOf(result.total) ?? ''}` : column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {linesOf(result, split).map((line, index) => (
                <SplitRow
                  key={line.name ?? ''}
                  line={line}
                  split={split}
                  result={result}
                  index={index}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </Waiting>
    </section>
  )
}

function Cache({ total }: { readonly total: Measures }) {
  const { cacheEfficiency, cacheHit } = total.rates
  const parts = lostParts(total)
  const lost = parts.reduce((sum, part) => sum + part.value, 0)
  const warmth = warmthText(total)
  return (
    <section className="usage-sign">
      <h2>
        缓存命中效率
        <b>
          {cacheEfficiency?.kind === 'known'
            ? formatPercent(Number(cacheEfficiency.value))
            : UNKNOWN_TEXT}
        </b>
      </h2>
      <p className="usage-note">
        本来读得到的，读到了多少。命中率{' '}
        {cacheHit.kind === 'known' ? formatPercent(Number(cacheHit.value)) : UNKNOWN_TEXT}
        ，是占全部输入多少。
      </p>
      {lost > 0 && (
        <ShareList label={`没读到的 ${compact(lost)}，为什么`} parts={parts} format={compact} />
      )}
      {warmth !== null && (
        <p className="usage-note">
          缓存保温 {formatNumber(total.keepAlive?.units ?? 0)} 次：{warmth}。
        </p>
      )}
    </section>
  )
}

function Speed({ requests }: { readonly requests: Measures | undefined }) {
  const { toFirstContent, whole } = requests?.duration ?? { toFirstContent: null, whole: null }
  const rows = [
    ['首字', toFirstContent],
    ['整次', whole],
  ] as const
  const top = Math.max(...rows.map(([, spread]) => spread?.p90 ?? 0))
  return (
    <section className="usage-sign">
      <h2>快慢</h2>
      <p className="usage-note">点是一半的请求比它快，灰条到头是九成。只算模型请求。</p>
      {rows.map(([name, spread]) => {
        const [middle, most] = [spread?.p50 ?? null, spread?.p90 ?? null]
        const text = `${secondsText(middle)}・${secondsText(most)}`
        return (
          <div key={name} className="usage-speed">
            <span className="usage-pair">
              {name}
              <b>{text}</b>
            </span>
            {middle !== null && most !== null && (
              <SpreadBar
                label={`${name}：一半在 ${secondsText(middle)}以内，九成在 ${secondsText(most)}以内`}
                middle={middle}
                most={most}
                top={top}
              />
            )}
          </div>
        )
      })}
    </section>
  )
}

function Failures({ requests }: { readonly requests: Measures | undefined }) {
  const failed = requests === undefined ? 0 : failedOf(requests)
  const rate = requests?.rates.failure
  return (
    <section className="usage-sign">
      <h2>
        没成的
        <b>{failed === 0 ? '没有' : `${formatNumber(failed)} 笔`}</b>
      </h2>
      <p className="usage-note">
        {failed > 0 && rate?.kind === 'known'
          ? `发出去的请求里失败 ${formatPercent(Number(rate.value))}。`
          : null}
        失败与重试也算在上面的用量里。
      </p>
      <FactList className="usage-facts">
        {(requests?.failed ?? []).map(({ cause, count }) => (
          <FactRow key={cause ?? ''} term={causeName(cause)}>
            {formatNumber(count)} 笔
          </FactRow>
        ))}
        {(requests?.retried ?? 0) > 0 && (
          <FactRow term="重试过">{formatNumber(requests!.retried)} 笔</FactRow>
        )}
        {(requests?.interrupted ?? 0) > 0 && (
          <FactRow term="中途停下的">{formatNumber(requests!.interrupted)} 笔</FactRow>
        )}
      </FactList>
    </section>
  )
}

/** Whether anything is off: the cache, how fast it answers, and what did not come through. */
export function Signs({ subject }: { readonly subject: WidgetSubject }): React.JSX.Element | null {
  const loaded = useQuery(subject, windowOf(subject.range, new Date()), ['source'])
  if (loaded.kind === 'ready' && loaded.value.total.units === 0) return null
  return (
    <Waiting loaded={loaded} label="有没有不对劲">
      {result => {
        const [requests] = ofSource(result.groups, 'model')
        return (
          <div className="usage-signs">
            <Cache total={result.total} />
            <Speed requests={requests} />
            <Failures requests={requests} />
          </div>
        )
      }}
    </Waiting>
  )
}
