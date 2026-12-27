import { useMemo, useRef, type CSSProperties, type ReactNode } from 'react'

import { CloseIcon } from '../icons/index.ts'
import { cn } from '../lib/utils.ts'
import { useSettleCue } from '../motion/motion.ts'

export type LaneTone = 'plain' | 'attention' | 'good' | 'quiet' | 'failed'
export type LaneMarkFace = Readonly<{ key: string; at: number; kind: 'in' | 'out' | 'clash' }>
export type LaneFace = Readonly<{
  key: string
  name: string
  tone: LaneTone
  word: ReactNode
  say: string | null
  doing: string | null
  told: string | null
  from: number
  to: number
  isUndone: boolean
  marks: readonly LaneMarkFace[]
  more?: ReactNode
}>

const at = (column: number, columns: number): CSSProperties =>
  ({ '--omne-lane-at': column / columns }) as CSSProperties
const along = (from: number, to: number, columns: number): CSSProperties =>
  ({
    '--omne-lane-at': from / columns,
    '--omne-lane-share': (to - from) / columns,
  }) as CSSProperties

type Through = Readonly<{ at: number; kind: 'start' | 'in' | 'out'; tone: LaneTone }>

const onceEach = <T,>(all: readonly T[], keyOf: (each: T) => string | number): readonly T[] => [
  ...new Map(all.map(each => [keyOf(each), each])).values(),
]
const oncePerColumn = (links: readonly Through[]): readonly Through[] =>
  onceEach(links, link => link.at)

const linksOf = ({ from, marks, tone }: LaneFace): readonly Through[] =>
  onceEach(
    [
      { at: from, kind: 'start', tone: 'plain' },
      ...marks.flatMap(({ at, kind }): Through[] =>
        kind === 'clash' ? [] : [{ at, kind, tone: kind === 'out' ? tone : 'plain' }],
      ),
    ],
    ({ kind, at }) => `${kind}-${String(at)}`,
  )

function Words({ lane }: { readonly lane: LaneFace }): React.JSX.Element {
  const words = useRef<HTMLSpanElement>(null)
  useSettleCue(words, `${lane.say ?? ''}\u0000${lane.doing ?? ''}`)
  return (
    <p className="omne-lane-words">
      <span className="omne-lane-word">{lane.word}</span>
      <span ref={words} className="omne-lane-say">
        {lane.say}
        {lane.say !== null && lane.doing !== null && <br />}
        {lane.doing}
      </span>
      {lane.told !== null && <span className="sr-only">{lane.told}</span>}
    </p>
  )
}

function LaneRow({
  lane,
  below,
  columns,
}: {
  readonly lane: LaneFace
  readonly below: readonly LaneFace[]
  readonly columns: number
}): React.JSX.Element {
  const passing = oncePerColumn(below.flatMap(linksOf))
  return (
    <li className="omne-lane" data-tone={lane.tone} data-undone={lane.isUndone || undefined}>
      <span className="omne-lane-field" aria-hidden="true">
        {passing.map(link => (
          <i
            key={link.at}
            className="omne-lane-passing"
            data-tone={link.tone}
            style={at(link.at, columns)}
          />
        ))}
        {linksOf(lane).map(link => (
          <i
            key={`${link.kind}-${String(link.at)}`}
            className="omne-lane-link"
            data-kind={link.kind}
            style={at(link.at, columns)}
          />
        ))}
        <i
          className="omne-lane-line"
          data-landed={
            lane.marks.some(({ at, kind }) => kind === 'out' && at === lane.to) || undefined
          }
          style={along(lane.from, lane.to, columns)}
        />
        {lane.marks.map(mark =>
          mark.kind === 'out' ? null : (
            <i
              key={mark.key}
              className="omne-lane-mark"
              data-kind={mark.kind}
              style={at(mark.at, columns)}
            >
              {mark.kind === 'clash' && <CloseIcon />}
            </i>
          ),
        )}
      </span>
      <span className="omne-lane-name" title={lane.name}>
        {lane.name}
      </span>
      <Words lane={lane} />
      {lane.more == null ? null : <div className="omne-lane-more">{lane.more}</div>}
    </li>
  )
}

export function LaneMap({
  label,
  main,
  now,
  columns,
  lanes,
  className,
}: {
  readonly label: string
  readonly main: string
  readonly now: number
  readonly columns: number
  readonly lanes: readonly LaneFace[]
  readonly className?: string
}): React.JSX.Element {
  const links = useMemo(() => oncePerColumn(lanes.flatMap(linksOf)), [lanes])
  const landed = lanes.flatMap(lane =>
    linksOf(lane).flatMap(({ kind, at }) => (kind === 'out' ? [{ lane, at }] : [])),
  )
  return (
    <div className={cn('omne-lanes', className)}>
      <div className="omne-lane" data-main="">
        <span className="omne-lane-field" aria-hidden="true">
          {links.map(link => (
            <i
              key={link.at}
              className="omne-lane-leaving"
              data-tone={link.tone}
              style={at(link.at, columns)}
            />
          ))}
          <i className="omne-lane-line" style={along(0, now, columns)} />
          {landed.map(({ lane, at: column }) => (
            <i
              key={`${lane.key}-${String(column)}`}
              className="omne-lane-mark"
              data-kind="landed"
              data-tone={lane.tone}
              data-undone={lane.isUndone || undefined}
              style={at(column, columns)}
            />
          ))}
        </span>
        <span className="omne-lane-name" title={main}>
          {main}
        </span>
      </div>
      <ul aria-label={label}>
        {lanes.map((lane, index) => (
          <LaneRow key={lane.key} lane={lane} below={lanes.slice(index + 1)} columns={columns} />
        ))}
      </ul>
    </div>
  )
}
