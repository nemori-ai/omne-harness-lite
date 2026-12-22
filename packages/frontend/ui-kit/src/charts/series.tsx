import { lazy, Suspense } from 'react'
import { formatNumber } from './format.ts'
import {
  CHART_COPY,
  ChartFrame,
  ChartLegend,
  ChartWords,
  SeriesTable,
  seriesState,
  type ChartCopy,
  type ChartFormat,
  type ChartRow,
  type ChartSeries,
} from './frame.tsx'
import type { PlotKind, PlotProps } from './plot.tsx'

export type SeriesChartProps = Readonly<{
  label: string
  series: readonly ChartSeries[]
  rows: readonly ChartRow[]
  format?: ChartFormat
  height?: number
  mark?: string
  copy?: ChartCopy
}>

function NoPlot({ copy }: PlotProps): React.JSX.Element {
  return <ChartWords>{copy.unread}</ChartWords>
}

const Plot = lazy(() => import('./plot.tsx').catch(() => ({ default: NoPlot })))

function SeriesChart({
  kind,
  label,
  series,
  rows,
  format = formatNumber,
  height = 200,
  mark,
  copy = CHART_COPY,
}: SeriesChartProps & { readonly kind: PlotKind }): React.JSX.Element {
  return (
    <ChartFrame
      label={label}
      state={seriesState(series, rows)}
      table={<SeriesTable series={series} rows={rows} mark={mark} format={format} copy={copy} />}
      copy={copy}
    >
      <Suspense fallback={<div aria-hidden="true" style={{ height }} />}>
        <Plot
          name={label}
          kind={kind}
          series={series}
          rows={rows}
          mark={mark}
          format={format}
          height={height}
          copy={copy}
        />
      </Suspense>
      {(series.length > 1 || mark !== undefined) && <ChartLegend series={series} mark={mark} />}
    </ChartFrame>
  )
}

export function StackedBarChart(props: SeriesChartProps): React.JSX.Element {
  return <SeriesChart {...props} kind="bar" />
}

export function LineChart(props: SeriesChartProps): React.JSX.Element {
  return <SeriesChart {...props} kind="line" />
}

export function AreaChart(props: SeriesChartProps): React.JSX.Element {
  return <SeriesChart {...props} kind="area" />
}
