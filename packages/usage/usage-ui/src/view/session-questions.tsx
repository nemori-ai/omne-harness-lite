import {
  Ago,
  FactList,
  FactRow,
  formatNumber,
  formatPercent,
  LevelBar,
  Segmented,
  StackedBarChart,
  UNKNOWN_TEXT,
} from '@omne-harness/ui-kit'
import { useState } from 'react'
import { linesOf, ofSource, trendOf, unitOf, type Split } from '../model/figures.ts'
import { sinceFirst, wholeOf } from '../model/range.ts'
import { tokensOf, type QueryResult } from '../model/shapes.ts'
import type { WidgetSubject } from '../points.ts'
import { costText, secondsText } from './amounts.ts'
import { bucketLabel, dateOf, useQuery, Waiting } from './asking.tsx'
import { causeName, splitName } from './names.ts'
import { usePanel } from './present.tsx'
import { refused, useLoaded } from './reads.ts'

const compact = (value: number | null): string => formatNumber(value, { compact: true })

/** How much still fits: the share taken, where the session is condensed by itself, and as of when that is known. */
export function Room({ subject }: { readonly subject: WidgetSubject }): React.JSX.Element | null {
  const { reads, tenant } = usePanel()
  const { session } = subject
  const loaded = useLoaded(reads, JSON.stringify(['occupancy', tenant, session]), () =>
    session === null ? Promise.resolve(refused('not-found')) : reads.occupancy(tenant, session),
  )
  if (loaded.kind !== 'ready' || loaded.value.kind !== 'known') return null
  const { percent, used, window, compactAtPercent, asOf } = loaded.value
  const share = Number(percent) / 100
  return (
    <section className="usage-room" aria-labelledby="usage-room">
      <h2 id="usage-room" className="usage-pair">
        还能装多少
        <b>已用 {formatPercent(share)}</b>
      </h2>
      <LevelBar
        label="上下文已用"
        share={share}
        mark={
          compactAtPercent === null
            ? undefined
            : { share: Number(compactAtPercent) / 100, label: '到此先压缩' }
        }
      />
      <p className="usage-pair usage-note">
        <span>已用 {compact(Number(used))}</span>
        <span>
          {compactAtPercent === null
            ? ''
            : `到 ${formatPercent(Number(compactAtPercent) / 100)} 先压缩，`}
          共 {compact(Number(window))}
        </span>
      </p>
      <p className="usage-note">
        截至上一次请求，
        <Ago at={dateOf(asOf.at).toISOString()} />。
      </p>
    </section>
  )
}

type Half = Extract<Split, 'purpose' | 'model'>
const HALVES = [
  { value: 'purpose', label: '按用途' },
  { value: 'model', label: '按模型' },
] as const
const GROUPED = { purpose: ['source', 'purpose'], model: ['source', 'model'] } as const

/** The session's own trend from its first record on. */
function Trend({ subject, first }: { readonly subject: WidgetSubject; readonly first: Date }) {
  const [half, setHalf] = useState<Half>('purpose')
  const window = sinceFirst(first, new Date())
  const loaded = useQuery(subject, window, GROUPED[half])
  return (
    <>
      <Segmented label="走势按什么分" value={half} onValueChange={setHalf} options={HALVES} />
      <Waiting loaded={loaded} label="走势">
        {result => (
          <>
            <StackedBarChart
              label={window.bucket === 'hour' ? '每小时花了多少' : '每天花了多少'}
              height={132}
              {...trendOf(result, 'cost', {
                of: bucketLabel(window.bucket),
                name: name => splitName(half, name),
                split: half,
              })}
            />
            <Lines result={result} split={half} />
          </>
        )}
      </Waiting>
    </>
  )
}

function Lines({ result, split }: { readonly result: QueryResult; readonly split: Half }) {
  return (
    <FactList className="usage-facts usage-lines">
      {linesOf(result, split).map(({ name, measures }) => (
        <FactRow key={name ?? ''} term={splitName(split, name)}>
          <span className="usage-lines-tokens">{compact(tokensOf(measures))}</span>
          {costText(measures, unitOf(result.total)) ?? UNKNOWN_TEXT}
        </FactRow>
      ))}
    </FactList>
  )
}

/** What this session alone has used since it began. */
export function SessionSpent({ subject }: { readonly subject: WidgetSubject }): React.JSX.Element {
  const loaded = useQuery(subject, wholeOf(new Date()), ['source'])
  return (
    <Waiting loaded={loaded} label="这个会话用了多少">
      {result => {
        const [requests] = ofSource(result.groups, 'model')
        const { earliest } = result.coverage
        if (requests === undefined || earliest === null)
          return <p className="usage-note">这个会话还没有发过模型请求。</p>
        const { tokens } = result.total
        const part = (kind: keyof typeof tokens): string => compact(Number(tokens[kind].known))
        return (
          <section className="usage-session-spent" aria-labelledby="usage-session-spent">
            <h2 id="usage-session-spent">这个会话用了多少</h2>
            <strong className="usage-total">{costText(result.total) ?? UNKNOWN_TEXT}</strong>
            <p className="usage-note">
              {formatNumber(requests.calls)} 次请求。输入 {part('input')}，输出 {part('output')}
              ，缓存读 {part('cache-read')}，缓存写 {part('cache-write')}。
              {result.total.cost.unknown > 0
                ? `另有 ${formatNumber(result.total.cost.unknown)} 笔费用不知道。`
                : null}
              派出去的子会话各算各的。
            </p>
            <Trend subject={subject} first={dateOf(earliest)} />
          </section>
        )
      }}
    </Waiting>
  )
}

/** Whether anything is off in this session; it asks what the card above asks, so it costs no read of its own. */
export function SessionSigns({
  subject,
}: {
  readonly subject: WidgetSubject
}): React.JSX.Element | null {
  const loaded = useQuery(subject, wholeOf(new Date()), ['source'])
  if (loaded.kind !== 'ready') return null
  const [requests] = ofSource(loaded.value.groups, 'model')
  if (requests === undefined) return null
  const { cacheHit } = requests.rates
  const first = requests.duration.toFirstContent.p50
  return (
    <FactList className="usage-facts" aria-label="快慢与失败">
      <FactRow term="缓存命中率">
        {cacheHit.kind === 'known' ? formatPercent(Number(cacheHit.value)) : UNKNOWN_TEXT}
      </FactRow>
      <FactRow term="首字，一半比它快">{secondsText(first)}</FactRow>
      <FactRow term="没成的">
        {requests.failed.length === 0
          ? '没有'
          : requests.failed
              .map(({ cause, count }) => `${causeName(cause)} ${formatNumber(count)} 笔`)
              .join('、')}
      </FactRow>
    </FactList>
  )
}
