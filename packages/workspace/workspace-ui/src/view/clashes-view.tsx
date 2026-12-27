import { CodeSurface } from '@omne-harness/ui-kit'
import type {
  WorkspaceLandingReadBody,
  WorkspaceCopyPlaceBody,
} from '@omne-harness/workspace-protocol'
import { useEffect, useRef, useState } from 'react'
import type { CopiesBook } from '../model/copies-book.ts'
import { clashKindWords, whoseWords } from '../model/copy-words.ts'
import type { SourceNow } from '../model/session-copies.ts'

type Settled = WorkspaceLandingReadBody['settled']
type Piece = Settled[number]['now']

const isClashing = (copy: SourceNow['copies'][number]): boolean =>
  copy.kind === 'own' && copy.stage.kind === 'rework' && copy.stage.why.kind === 'clashing'

function PieceText({ who, piece }: Readonly<{ who: string; piece: Piece }>) {
  const { lines, more } = piece
  return (
    <>
      <CodeSurface name={who} text={lines.length === 0 ? '（这几行删掉了）' : lines.join('\n')} />
      {more === 0 ? null : <small>{`还有 ${String(more)} 行没有列出`}</small>}
    </>
  )
}

const lineAt = (piece: Piece | undefined): string =>
  piece === undefined ? '' : ` 第 ${String(piece.line)} 行`

function Place({ name, place }: Readonly<{ name: string; place: WorkspaceCopyPlaceBody }>) {
  const { path, how, sides, with: by } = place
  const other = whoseWords(by) ?? '别处的改动'
  const kind = clashKindWords(how)
  return (
    <li>
      <h5>
        {path}
        {kind === null ? lineAt(sides?.theirs) : null}
        <span>{kind === null ? '两边改了同一处' : `${kind}，另一边是${other}`}</span>
      </h5>
      {sides === null ? null : (
        <div className="workspace-clash-sides">
          <PieceText who={other} piece={sides.theirs} />
          <PieceText who={name} piece={sides.own} />
        </div>
      )}
    </li>
  )
}

/** Which of these copies landed, each with its landing. */
const landedOf = (copies: SourceNow['copies'], wanted: ReadonlySet<string>): readonly string[] =>
  copies.flatMap(copy => {
    if (copy.kind !== 'own' || !wanted.has(copy.copy) || !('landed' in copy.stage)) return []
    const landing = copy.stage.landed?.landing
    return landing === undefined ? [] : [`${copy.copy}\n${landing}`]
  })

/** What the clashes a person saw came to: read once each line that had some has landed, and kept until they go. */
function useSettled(book: CopiesBook, { at, copies }: SourceNow, isSeen: boolean) {
  const seen = useRef(new Set<string>())
  const [settled, setSettled] = useState<ReadonlyMap<string, Settled>>(new Map())
  useEffect(() => {
    if (isSeen) return
    seen.current.clear()
    setSettled(new Map())
  }, [isSeen])
  for (const copy of copies) if (isClashing(copy)) seen.current.add(copy.copy)
  const wanted = landedOf(copies, seen.current)
  useEffect(() => {
    let isLive = true
    for (const pair of wanted) {
      const [copy = '', landing = ''] = pair.split('\n')
      void book.readLanding(at, landing).then(read => {
        if (isLive && read.kind === 'read')
          setSettled(now => new Map([...now, [copy, read.value.settled]]))
      })
    }
    return () => void (isLive = false)
  }, [wanted.join('\u0000')])
  return settled
}

function Clashing({
  name,
  places,
}: Readonly<{ name: string; places: readonly WorkspaceCopyPlaceBody[] }>) {
  return (
    <section className="workspace-clashes">
      <h4>{`${name}撞着的地方`}</h4>
      <ul>
        {places.map((place, index) => (
          <Place key={`${place.path}-${String(index)}`} name={name} place={place} />
        ))}
      </ul>
    </section>
  )
}

function CameTo({ name, settled }: Readonly<{ name: string; settled: Settled }>) {
  return (
    <section className="workspace-clashes">
      <h4>{`${name}撞着的地方，解成了这样`}</h4>
      <ul>
        {settled.map(({ path, now: piece }, index) => (
          <li key={`${path}-${String(index)}`}>
            <h5>
              {path}
              {lineAt(piece)}
            </h5>
            <PieceText who="写进去的" piece={piece} />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Under the lines: each place where one of them clashes now, and what it was made into once it has landed. */
export function ClashesView({
  book,
  now,
  isSeen,
}: Readonly<{ book: CopiesBook; now: SourceNow; isSeen: boolean }>) {
  const settled = useSettled(book, now, isSeen)
  const group = (copy: SourceNow['copies'][number]) => {
    if (copy.kind !== 'own') return null
    if (isClashing(copy)) {
      const look = book.look(now.at, copy)
      const places = look.kind === 'read' ? look.value.places : []
      return places.length === 0 ? null : (
        <Clashing key={copy.copy} name={copy.name} places={places} />
      )
    }
    const done = settled.get(copy.copy) ?? []
    return done.length === 0 || !('landed' in copy.stage) ? null : (
      <CameTo key={copy.copy} name={copy.name} settled={done} />
    )
  }
  return <>{now.copies.map(group)}</>
}
