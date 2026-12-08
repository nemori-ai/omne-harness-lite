import { Fragment, useId, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'

import { HAND, type Point, type Stroke } from '../icons/brush.ts'
import { NamedIcon } from '../icons/index.ts'
import { cn } from '../lib/utils.ts'
import { LoadingIndicator } from '../patterns/loading-state.tsx'
import { layoutLines, type LineLayout, type LineLink, type LineRegion } from './layout.ts'
import {
  bead,
  bracket,
  railOf,
  returnTrack,
  ROW,
  runTrack,
  LINE,
  WASH,
  type Drawn,
  type Rail,
} from './track.ts'

export type LineState = 'ahead' | 'walked' | 'doing' | 'waiting' | 'stopped'
export type LineEnd = Readonly<{
  key: string
  label: string
  tone: 'plain' | 'failed'
  walked: boolean
  count: number | null
  hint: string | null
}>
export type LineBead = Readonly<{ key: string; hint: string; state: 'ahead' | 'walked' | 'doing' }>
export type LineStopFace = Readonly<{
  title: string
  icon: string
  hint: string | null
  aside: string | null
  ends: readonly LineEnd[]
  state: LineState
  tail: React.ReactElement | string | null
}>
export type LineLinkFace = Readonly<{
  walked: boolean
  beads: readonly LineBead[]
  hint: string | null
}>
export type LineFaces = Readonly<{
  stop(path: readonly string[]): LineStopFace
  link(path: readonly string[], link: LineLink): LineLinkFace
}>

const OPTION = '[role="option"]'
const MOVES: Readonly<Record<string, (at: number, last: number) => number>> = {
  ArrowDown: (at, last) => Math.min(at + 1, last),
  ArrowUp: at => Math.max(at - 1, 0),
  Home: () => 0,
  End: (_at, last) => last,
}
const SWEPT: ReadonlySet<LineState> = new Set<LineState>(['doing', 'waiting'])

const keyOf = (path: readonly string[]): string => path.join('\u0000')

function Ink({
  stroke,
  mask,
  rail,
}: {
  stroke: Stroke
  mask: string
  rail: Rail
}): React.JSX.Element {
  return (
    <>
      <path className="omne-linemap-trace" d={stroke.ink} />
      <mask
        id={mask}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width={rail.width}
        height={rail.height}
      >
        <path
          className="omne-linemap-brush"
          d={stroke.trail}
          fill="none"
          stroke="white"
          strokeWidth={HAND.width * LINE + 1}
          pathLength={1}
        />
      </mask>
      <path className="omne-linemap-wet" d={stroke.ink} mask={`url(#${mask})`} />
    </>
  )
}

type Mark = Readonly<{ key: string; at: Point }>

function Line({
  name,
  drawn,
  face,
  mask,
  rail,
  children,
}: {
  name: string
  drawn: Drawn
  face: LineLinkFace
  mask: string
  rail: Rail
  children?: ReactNode
}): React.JSX.Element {
  const spots = drawn.beads(face.beads.length)
  return (
    <g data-line={name} data-walked={face.walked}>
      {face.hint !== null && <title>{face.hint}</title>}
      <Ink stroke={drawn.stroke} mask={mask} rail={rail} />
      {children}
      {face.beads.map((one, at) => (
        <g key={one.key} data-bead={one.key} data-state={one.state} className="omne-linemap-bead">
          <title>{one.hint}</title>
          <path d={bead(spots[at]!).ink} />
        </g>
      ))}
    </g>
  )
}

const marksOf = (name: string, drawn: Drawn, face: LineLinkFace): Mark[] =>
  drawn
    .beads(face.beads.length)
    .flatMap((at, index) =>
      face.beads[index]!.state === 'doing'
        ? [{ key: `${name}/${face.beads[index]!.key}`, at }]
        : [],
    )

function Lines({
  layout,
  rail,
  path,
  faces,
  nested,
}: {
  layout: LineLayout
  rail: Rail
  path: readonly string[]
  faces: LineFaces
  nested: boolean
}): React.JSX.Element {
  const id = useId()
  const backs = layout.returns.map((back, index) => {
    const track = returnTrack(layout, rail, index, back)
    const face = (from: string): LineLinkFace => faces.link(path, { from, to: back.to, back: true })
    return { back, track, face, walked: back.from.some(from => face(from).walked) }
  })
  const runs = layout.runs.map(run => ({
    name: `${run.from}>${run.to}`,
    drawn: runTrack(layout, rail, run),
    face: faces.link(path, { from: run.from, to: run.to, back: false }),
  }))
  const marks = [
    ...runs.flatMap(({ name, drawn, face }) => marksOf(name, drawn, face)),
    ...backs.flatMap(({ back, track, face }) => [
      ...(track.turn === null ? [] : marksOf(`${back.to}~${back.to}`, track.turn, face(back.to))),
      ...track.branches.flatMap(({ from, drawn }) =>
        marksOf(`${from}~${back.to}`, drawn, face(from)),
      ),
    ]),
  ]
  return (
    <>
      <svg
        className="omne-linemap-lines"
        viewBox={`0 0 ${rail.width} ${rail.height}`}
        fill="currentColor"
        aria-hidden="true"
        focusable="false"
      >
        {nested && <path className="omne-linemap-bracket" d={bracket(rail).ink} />}
        {backs.map(({ back, track, face, walked }, index) => (
          <g key={back.to} data-return={back.to} data-walked={walked}>
            {track.trunks.map(trunk => (
              <path key={trunk.ink} className="omne-linemap-trunk" d={trunk.ink} />
            ))}
            {track.turn === null ? (
              track.heads.map(stroke => (
                <path key={stroke.ink} className="omne-linemap-head" d={stroke.ink} />
              ))
            ) : (
              <Line
                name={`${back.to}~${back.to}`}
                drawn={track.turn}
                face={face(back.to)}
                mask={`${id}-turn-${index}`}
                rail={rail}
              >
                {track.heads.map(stroke => (
                  <path key={stroke.ink} className="omne-linemap-head" d={stroke.ink} />
                ))}
              </Line>
            )}
            {track.branches.map(({ from, drawn }) => (
              <Line
                key={from}
                name={`${from}~${back.to}`}
                drawn={drawn}
                face={face(from)}
                mask={`${id}-back-${index}-${from}`}
                rail={rail}
              />
            ))}
          </g>
        ))}
        {runs.map(({ name, drawn, face }) => (
          <Line
            key={name}
            name={name}
            drawn={drawn}
            face={face}
            mask={`${id}-${name}`}
            rail={rail}
          />
        ))}
      </svg>
      {marks.map(({ key, at }) => (
        <span
          key={key}
          className="omne-linemap-mark"
          style={
            {
              '--omne-linemap-x': at[0] / ROW,
              '--omne-linemap-y': at[1] / ROW,
            } as React.CSSProperties
          }
        >
          <LoadingIndicator size="sm" />
        </span>
      ))}
    </>
  )
}

function Words({ face }: { face: LineStopFace }): React.JSX.Element {
  return (
    <span className="omne-linemap-words">
      <span>{face.title}</span>
      {face.aside !== null && <span className="omne-linemap-aside">{face.aside}</span>}
      {face.ends.length > 0 && (
        <span className="omne-linemap-ends">
          {'→ '}
          {face.ends.map((end, at) => (
            <Fragment key={end.key}>
              {at > 0 && '、'}
              <span
                data-end={end.key}
                data-tone={end.tone}
                data-walked={end.walked}
                title={end.hint ?? undefined}
              >
                {end.label}
                {end.count !== null && ` ${end.count}`}
              </span>
            </Fragment>
          ))}
        </span>
      )}
    </span>
  )
}

type Choosing = Readonly<{ chosen: string | null; choose(path: readonly string[]): void }>

function Region({
  layout,
  path,
  faces,
  choosing,
}: {
  layout: LineLayout
  path: readonly string[]
  faces: LineFaces
  choosing: Choosing
}): React.JSX.Element {
  const nested = path.length > 0
  const rail = railOf(layout, nested)
  return (
    <div
      className="omne-linemap-region"
      style={
        {
          '--omne-linemap-rail': rail.width / ROW,
          '--omne-linemap-span': layout.span,
        } as React.CSSProperties
      }
    >
      <Lines layout={layout} rail={rail} path={path} faces={faces} nested={nested} />
      {layout.rows.map(row => {
        const here = [...path, row.id]
        const face = faces.stop(here)
        const selected = keyOf(here) === choosing.chosen
        const tailed = face.state === 'doing' || face.tail !== null
        return (
          <Fragment key={row.id}>
            <button
              type="button"
              role="option"
              aria-selected={selected}
              data-control="row"
              data-selected={selected}
              data-state={face.state}
              className="omne-linemap-row"
              title={face.hint ?? undefined}
              onClick={() => choosing.choose(here)}
            >
              {SWEPT.has(face.state) && (
                <svg
                  className="omne-linemap-wash"
                  viewBox={`0 0 320 ${ROW}`}
                  preserveAspectRatio="none"
                  fill="currentColor"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d={WASH.ink} />
                </svg>
              )}
              <span
                className="omne-linemap-seat"
                style={{ '--omne-linemap-at': rail.lane(row.lane) / ROW } as React.CSSProperties}
              >
                <NamedIcon name={face.icon} />
              </span>
              <Words face={face} />
              {tailed && (
                <span className="omne-linemap-tail">
                  {face.state === 'doing' && <LoadingIndicator size="sm" />}
                  {face.tail}
                </span>
              )}
            </button>
            {row.body !== null && (
              <div className="omne-linemap-body" role="group" aria-label={face.title}>
                <Region layout={row.body} path={here} faces={faces} choosing={choosing} />
              </div>
            )}
          </Fragment>
        )
      })}
    </div>
  )
}

export function LineMap({
  label,
  region,
  faces,
  selected,
  onSelect,
  className,
}: {
  readonly label: string
  readonly region: LineRegion
  readonly faces: LineFaces
  readonly selected: readonly string[] | null
  readonly onSelect: (path: readonly string[]) => void
  readonly className?: string
}): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const layout = useMemo(() => layoutLines(region), [region])

  useLayoutEffect(() => {
    const rows = [...host.current!.querySelectorAll<HTMLButtonElement>(OPTION)]
    const stop = rows.find(row => row.getAttribute('aria-selected') === 'true') ?? rows[0]
    for (const row of rows) row.tabIndex = row === stop ? 0 : -1
  })

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const rows = [...host.current!.querySelectorAll<HTMLButtonElement>(OPTION)]
    const at = rows.indexOf(event.target as HTMLButtonElement)
    const move = MOVES[event.key]
    if (move === undefined || at < 0) return
    event.preventDefault()
    rows[move(at, rows.length - 1)]!.focus()
  }

  return (
    <div
      ref={host}
      role="listbox"
      aria-label={label}
      className={cn('omne-linemap', className)}
      onKeyDown={onKeyDown}
    >
      <Region
        layout={layout}
        path={[]}
        faces={faces}
        choosing={{ chosen: selected === null ? null : keyOf(selected), choose: onSelect }}
      />
    </div>
  )
}
