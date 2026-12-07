import type { PointContributor } from '@omne-harness/shell-contract'
import {
  ActionTooltip,
  AreaChart,
  formatNumber,
  LineChart,
  ShareBar,
  ShareRing,
  StackedBarChart,
  type ChartRow,
  type ChartSeries,
  type SharePart,
} from '@omne-harness/ui-kit'
import { usageOccupancy } from '../parts.ts'
import { usagePresentation } from '../points.ts'

type Drawn = Readonly<Record<string, unknown>>
const label = (data: Drawn): string => (typeof data['label'] === 'string' ? data['label'] : '')
const series = (data: Drawn) => ({
  label: label(data),
  series: (data['series'] ?? []) as readonly ChartSeries[],
  rows: (data['rows'] ?? []) as readonly ChartRow[],
})
const parts = (data: Drawn) => (data['parts'] ?? []) as readonly SharePart[]
const reading = (data: Drawn) => ({
  percent: typeof data['percent'] === 'number' ? data['percent'] : null,
  mark: typeof data['mark'] === 'number' ? data['mark'] : null,
  caption: typeof data['caption'] === 'string' ? data['caption'] : null,
})

/** What a reading says in words, and whether it needs care: past the compaction mark, or past 100%. */
function spoken(data: Drawn) {
  const { percent, mark, caption } = reading(data)
  if (percent === null) return null
  const shown = `${formatNumber(percent)}%`
  const said = `${label(data)} ${shown}${caption === null ? '' : `，${caption}`}`
  return { percent, shown, said, caution: percent > 100 || (mark !== null && percent > mark) }
}

/** A small ring that fills with the share: the words are in its hint, on hover or focus; amber when it needs care. */
function Ring({ data }: { readonly data: Drawn }): React.JSX.Element | null {
  const read = spoken(data)
  if (read === null) return null
  return (
    <ActionTooltip label={read.said}>
      <span
        className="usage-ring"
        {...usageOccupancy.props}
        role="img"
        aria-label={read.said}
        tabIndex={0}
        data-tone={read.caution ? 'caution' : undefined}
      >
        <ShareRing share={read.percent} />
      </span>
    </ActionTooltip>
  )
}

/** A quiet number: what it is, as of when, is in its hint. Past the compaction mark or past 100% it is amber. */
function Percent({ data }: { readonly data: Drawn }): React.JSX.Element | null {
  const read = spoken(data)
  if (read === null) return null
  const { shown, said, caution } = read
  return (
    <span
      className="usage-percent"
      {...usageOccupancy.props}
      data-tone={caution ? 'caution' : undefined}
      title={said}
    >
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{said}</span>
    </span>
  )
}

export const NATIVE_PRESENTATIONS = {
  series: [
    {
      id: 'usage.stacked-bar',
      label: '堆叠柱',
      draw: (data: Drawn) => <StackedBarChart {...series(data)} />,
    },
    { id: 'usage.line', label: '折线', draw: (data: Drawn) => <LineChart {...series(data)} /> },
    { id: 'usage.area', label: '面积', draw: (data: Drawn) => <AreaChart {...series(data)} /> },
  ],
  breakdown: [
    {
      id: 'usage.share-bar',
      label: '占比条',
      draw: (data: Drawn) => <ShareBar label={label(data)} parts={parts(data)} />,
    },
    {
      id: 'usage.share-list',
      label: '列表',
      draw: (data: Drawn) => (
        <figure className="usage-share-list" aria-label={label(data)}>
          <figcaption>{label(data)}</figcaption>
          <ul>
            {parts(data).map(part => (
              <li key={part.key}>
                <span>{part.label}</span>
                <span>{formatNumber(part.value)}</span>
              </li>
            ))}
          </ul>
        </figure>
      ),
    },
  ],
  reading: [
    { id: 'usage.ring', label: '圆环', draw: (data: Drawn) => <Ring data={data} /> },
    { id: 'usage.percent', label: '百分比', draw: (data: Drawn) => <Percent data={data} /> },
  ],
} as const

export function contributePresentations(shell: PointContributor): void {
  for (const [shape, items] of Object.entries(NATIVE_PRESENTATIONS))
    items.forEach((item, order) =>
      usagePresentation.contribute(shell, shape, {
        id: item.id,
        order,
        label: item.label,
        render: ({ subject }) => item.draw(subject),
      }),
    )
}
