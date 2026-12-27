import {
  Ago,
  Button,
  IconButton,
  InlineNotice,
  ConversationIcon,
  DoneIcon,
  ListReadingRow,
  LoadingState,
  RetryIcon,
  UndoIcon,
  QuestionIcon,
  useArrival,
  useSettleCue,
} from '@omne-harness/ui-kit'
import type { WorkspaceLandingBody } from '@omne-harness/workspace-protocol'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CopiesBook } from '../model/copies-book.ts'
import type { CopyActs } from '../model/copy-acts.ts'
import type { KeptAside } from '../model/directory-conventions.ts'
import { landingSaid, type LandingMove } from '../model/landing-words.ts'
import { workspaceLanding } from '../parts.ts'
import type { SourceNow } from '../model/session-copies.ts'
import { KeptAsides } from './kept-aside.tsx'

type Face = Readonly<{ icon: typeof UndoIcon; label: string; isReversed: boolean }>
const MOVES: Readonly<Record<LandingMove, Face>> = {
  'undo-landing': { icon: UndoIcon, label: '退回', isReversed: false },
  'redo-landing': { icon: UndoIcon, label: '再要回来', isReversed: true },
  'sort-out-landing': { icon: ConversationIcon, label: '在一个会话里处理', isReversed: false },
}

/** What came of what a person asked of a copy or a landing, under its row. */
export function ActTold({
  acts,
  id,
  again,
}: Readonly<{ acts: CopyActs; id: string; again: () => void }>) {
  const act = acts.of(id)
  if (act === null || 'doing' in act || act.told.text === null) return null
  const { text, tone, pending } = act.told
  return (
    <InlineNotice
      tone={tone}
      role="status"
      dismissLabel="收掉"
      onDismiss={() => acts.putAway(id)}
      {...(pending === null
        ? {}
        : { action: { label: '再确认一次', icon: RetryIcon, onClick: again } })}
    >
      {text}
    </InlineNotice>
  )
}

export type LandingDoing = Readonly<{
  book: CopiesBook
  acts: CopyActs
  move: (move: LandingMove, landing: WorkspaceLandingBody, now: SourceNow) => void
  open: (landing: WorkspaceLandingBody, now: SourceNow) => void
  readAside: (now: SourceNow, id: string) => Promise<string | null>
}>

function LandingRow({
  landing,
  now,
  doing,
  rows,
  still,
}: Readonly<{
  landing: WorkspaceLandingBody
  now: SourceNow
  doing: LandingDoing
  rows: readonly WorkspaceLandingBody[]
  still: boolean
}>) {
  const row = useRef<HTMLLIElement>(null)
  useArrival(row, { still })
  const { acts } = doing
  const {
    name,
    files,
    checked,
    isChecked,
    command,
    isOut,
    standing,
    isAt: at,
    notes,
    move,
  } = landingSaid(landing)
  const id = landing.landing
  const isAt = rows.find(each => each.landing === at)
  const act = acts.of(id)
  const words = useRef<HTMLSpanElement>(null)
  useSettleCue(words, standing ?? '')
  const facts = [checked, ...notes].join('；')
  const aside: readonly KeptAside[] =
    landing.kind === 'own'
      ? landing.aside.map(({ overwritten }) => ({ id: overwritten, what: 'overwritten' }))
      : []
  const Mark = isOut ? UndoIcon : isChecked ? DoneIcon : QuestionIcon
  const face = move === null ? null : MOVES[move]
  return (
    <li
      ref={row}
      className="workspace-landing"
      data-out={isOut || undefined}
      {...workspaceLanding.props}
    >
      <div className="workspace-landing-row">
        <ListReadingRow
          className="workspace-landing-face"
          mark={<Mark />}
          title={
            <span className="workspace-landing-what">
              <strong>{name}</strong> <span>{files}</span>
            </span>
          }
          facts={
            <span ref={words} className="workspace-landing-facts">
              {standing === null ? null : <b>{standing}</b>}
              <span>
                {facts}
                {command === null ? null : (
                  <>
                    {' '}
                    <code>{command}</code>
                  </>
                )}
              </span>
              <Ago at={new Date(landing.atMs).toISOString()} />
            </span>
          }
          onSelect={() => doing.open(landing, now)}
        />
        {face === null || move === null ? null : (
          <IconButton
            label={`${face.label}「${name}」`}
            size="icon"
            aria-busy={(act !== null && 'doing' in act) || undefined}
            onClick={() => doing.move(move, landing, now)}
          >
            <face.icon
              aria-hidden="true"
              {...(face.isReversed && { 'data-icon-reversed': '', className: '-scale-x-100' })}
            />
          </IconButton>
        )}
      </div>
      {isAt === undefined ? null : (
        <Button
          variant="link"
          size="compact"
          className="workspace-landing-at"
          onClick={() => doing.open(isAt, now)}
        >
          看 agent 改了什么
        </Button>
      )}
      <ActTold acts={acts} id={id} again={() => void acts.askAgain(id)} />
      <KeptAsides
        file="同一个文件"
        aside={aside}
        read={overwritten => doing.readAside(now, overwritten)}
      />
    </li>
  )
}

/** Reads on when the end of what was read comes into sight. */
function ReadOn({ onSeen }: Readonly<{ onSeen: () => void }>) {
  const end = useRef<HTMLDivElement>(null)
  const latest = useRef(onSeen)
  latest.current = onSeen
  useEffect(() => {
    if (end.current === null) return undefined
    const observer = new IntersectionObserver(entries => {
      if (entries.at(-1)?.isIntersecting === true) latest.current()
    })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={end}>
      <LoadingState label="正在读更早的…" />
    </div>
  )
}

/** What landed in one instance, the latest first, each with what a person can do with it. */
export function LandingsView({ now, doing }: Readonly<{ now: SourceNow; doing: LandingDoing }>) {
  const { landings, at, source } = now
  const { acts, book } = doing
  useSyncExternalStore(acts.told.subscribe, acts.told.count)
  const [first] = useState(
    () =>
      new Set(
        landings.kind === 'read' ? landings.value.landings.map(({ landing }) => landing) : [],
      ),
  )
  if (landings.kind === 'unread') return <LoadingState label="正在读合进来的…" />
  if (landings.kind === 'unreadable')
    return (
      <InlineNotice
        tone="neutral"
        action={{
          label: '再读一次',
          icon: RetryIcon,
          onClick: () => void book.readAgain(at, source),
        }}
      >
        现在读不到合进来了什么：{landings.reason}。
      </InlineNotice>
    )
  const { landings: rows, next } = landings.value
  return (
    <section className="workspace-landings">
      <h4>合进来的</h4>
      {rows.length === 0 ? (
        <p>还没有。哪一路做完、验过了，就会出现在这里。</p>
      ) : (
        <>
          <p>退回只退文件；发出去的请求、数据库里的改动不会退。</p>
          <ul>
            {rows.map(landing => (
              <LandingRow
                key={landing.landing}
                landing={landing}
                now={now}
                doing={doing}
                rows={rows}
                still={first.has(landing.landing)}
              />
            ))}
          </ul>
          {next === null ? null : (
            <ReadOn key={next} onSeen={() => void book.readMore(at, source)} />
          )}
        </>
      )}
    </section>
  )
}
