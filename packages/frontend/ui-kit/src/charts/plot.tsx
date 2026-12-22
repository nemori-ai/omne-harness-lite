import {
  Area,
  AreaChart as AreaFrame,
  Bar,
  BarChart as BarFrame,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart as LineFrame,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useWritten } from './written.ts'
import {
  markClass,
  Unknown,
  type ChartCopy,
  type ChartFormat,
  type ChartRow,
  type ChartSeries,
} from './frame.tsx'

export type PlotKind = 'bar' | 'line' | 'area'
export type PlotProps = Readonly<{
  name: string
  kind: PlotKind
  series: readonly ChartSeries[]
  rows: readonly ChartRow[]
  mark: string | undefined
  format: ChartFormat
  height: number
  copy: ChartCopy
}>
type Datum = Record<string, string | number | null>

const INK = 'currentColor'
const CURSOR = { fill: INK, stroke: INK, className: 'omne-chart-cursor' }
const ACTIVE_DOT = { stroke: 'none' }
const MARGIN = { top: 8, right: 16, bottom: 0, left: 0 }
const WIDEST = 32
const keyOf = (index: number): string => `s${index}`

function dataOf(series: readonly ChartSeries[], rows: readonly ChartRow[]): Datum[] {
  return rows.map(row => {
    const datum: Datum = { x: row.label, mark: row.mark ?? null }
    series.forEach((item, index) => {
      datum[keyOf(index)] = row.values[item.key] ?? null
    })
    return datum
  })
}

type TooltipItem = Readonly<{ payload?: unknown }>

function TooltipBody({
  active,
  label,
  payload,
  series,
  mark,
  format,
  copy,
}: {
  readonly active: boolean | undefined
  readonly label: unknown
  readonly payload: readonly TooltipItem[] | undefined
  readonly series: readonly ChartSeries[]
  readonly mark: string | undefined
  readonly format: ChartFormat
  readonly copy: ChartCopy
}): React.JSX.Element | null {
  const datum = payload?.[0]?.payload as Datum | undefined
  if (active !== true || datum === undefined) return null
  return (
    <div className="omne-chart-tooltip">
      <p>{String(label)}</p>
      <ul>
        {series.map((item, index) => {
          const value = datum[keyOf(index)]
          return (
            <li key={item.key}>
              <span className={`omne-chart-swatch ${markClass(index)}`} aria-hidden="true" />
              {item.label}：{typeof value === 'number' ? format(value) : <Unknown copy={copy} />}
            </li>
          )
        })}
        {mark !== undefined && typeof datum['mark'] === 'number' && (
          <li>
            <span className="omne-chart-swatch omne-chart-mark-swatch" aria-hidden="true" />
            {mark}：{format(datum['mark'])}
          </li>
        )}
      </ul>
    </div>
  )
}

const known = (data: readonly Datum[], key: string, at: number): boolean =>
  typeof data[at]?.[key] === 'number'

type PointProps = Readonly<{ cx?: number; cy?: number; index?: number }>

const pointOf = (data: readonly Datum[], series: number) =>
  function Point({ cx, cy, index = -1 }: PointProps): React.JSX.Element {
    const key = keyOf(series)
    const lone =
      known(data, key, index) && !known(data, key, index - 1) && !known(data, key, index + 1)
    return lone && cx !== undefined && cy !== undefined ? (
      <circle
        key={index}
        className={`omne-chart-point ${markClass(series)}`}
        cx={cx}
        cy={cy}
        r={3}
        fill={INK}
        stroke="none"
      />
    ) : (
      <g key={index} />
    )
  }

const markOf = (rows: number) => {
  const half = Math.min(WIDEST / 2 + 3, 260 / Math.max(rows, 1))
  return function Mark({ cx, cy, index }: PointProps): React.JSX.Element {
    return cx === undefined || cy === undefined || cy === null ? (
      <g key={index} />
    ) : (
      <path key={index} d={`M${cx - half} ${cy}h${half * 2}`} stroke={INK} strokeWidth={2} />
    )
  }
}

function marks(
  kind: PlotKind,
  series: readonly ChartSeries[],
  data: readonly Datum[],
): React.JSX.Element[] {
  return series.map((item, index) => {
    const shared = {
      key: item.key,
      dataKey: keyOf(index),
      name: item.label,
      className: markClass(index),
      isAnimationActive: false,
    }
    if (kind === 'bar')
      return <Bar {...shared} key={item.key} stackId="stack" fill={INK} maxBarSize={WIDEST} />
    if (kind === 'line')
      return (
        <Line
          {...shared}
          key={item.key}
          type="linear"
          dot={pointOf(data, index)}
          activeDot={ACTIVE_DOT}
          stroke={INK}
        />
      )
    return (
      <Area
        {...shared}
        key={item.key}
        type="linear"
        stackId="stack"
        dot={pointOf(data, index)}
        activeDot={ACTIVE_DOT}
        stroke={INK}
        fill={INK}
      />
    )
  })
}

function unknownMarks(
  series: readonly ChartSeries[],
  rows: readonly ChartRow[],
  copy: ChartCopy,
): React.JSX.Element[] {
  const texts = rows.map(row => {
    const unknown = series.filter(item => typeof row.values[item.key] !== 'number').length
    if (unknown === 0) return null
    return unknown === series.length ? copy.unknownValue : copy.unknownCount(unknown)
  })
  return rows.flatMap((row, at) => {
    const text = texts[at]
    if (text === null || text === undefined) return []
    const named = texts[at - 1] !== text
    return [
      <ReferenceLine
        key={row.label}
        x={row.label}
        className="omne-chart-unknown"
        stroke={INK}
        strokeDasharray="3 3"
        {...(named && {
          label: { value: text, position: at === 0 ? 'insideTopLeft' : 'insideTop', fill: INK },
        })}
      />,
    ]
  })
}

export default function Plot({
  name,
  kind,
  series,
  rows,
  mark,
  format,
  height,
  copy,
}: PlotProps): React.JSX.Element {
  const Frame =
    mark !== undefined
      ? ComposedChart
      : kind === 'bar'
        ? BarFrame
        : kind === 'line'
          ? LineFrame
          : AreaFrame
  const plot = useWritten(name, kind === 'line')
  const data = dataOf(series, rows)
  return (
    <div ref={plot}>
      <ResponsiveContainer width="100%" height={height} initialDimension={{ width: 480, height }}>
        <Frame data={data} accessibilityLayer className="omne-chart-plot" margin={MARGIN}>
          <CartesianGrid className="omne-chart-grid" vertical={false} stroke={INK} />
          <XAxis dataKey="x" className="omne-chart-axis" stroke={INK} tickLine={false} />
          <YAxis
            className="omne-chart-axis"
            stroke={INK}
            tickFormatter={format}
            tickLine={false}
            width={56}
          />
          <Tooltip
            isAnimationActive={false}
            cursor={CURSOR}
            content={props => (
              <TooltipBody
                active={props.active}
                label={props.label}
                payload={props.payload as readonly TooltipItem[] | undefined}
                series={series}
                mark={mark}
                format={format}
                copy={copy}
              />
            )}
          />
          {marks(kind, series, data)}
          {mark !== undefined && (
            <Line
              dataKey="mark"
              name={mark}
              className="omne-chart-marks"
              stroke="none"
              dot={markOf(rows.length)}
              activeDot={false}
              isAnimationActive={false}
            />
          )}
          {unknownMarks(series, rows, copy)}
        </Frame>
      </ResponsiveContainer>
    </div>
  )
}
