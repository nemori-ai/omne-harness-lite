import {
  Ago,
  Button,
  CloseIcon,
  DoneIcon,
  FactList,
  FactRow,
  IconButton,
  InlineNotice,
  LoadingIndicator,
  LoadingState,
  Prose,
  RetryIcon,
  StateWord,
  formatInstant,
  UndoIcon,
  useSettleCue,
  type Icon,
  type StateLabel,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import type { InboxDriver } from '../model/inbox-driver.ts'
import {
  isOpen,
  keyOf,
  snoozedUntil,
  typeLabelOf,
  type Entry,
  type MarkOperation,
  type Notice,
  type Opened,
  type State,
} from '../model/inbox-machine.ts'
import {
  notificationRow,
  notificationRowActions,
  notificationRowDetail,
  notificationRowTitle,
} from '../parts.ts'
import { wallNow } from '../model/snooze-times.ts'
import { SnoozeMenu } from './snooze-menu.tsx'
import type { Locate } from './standing-section.tsx'

const NOTICE: Readonly<Record<Notice, string>> = {
  'restore-first': '这一条已经办完或划掉了，要先恢复才能改。',
  superseded: '这一条已经被更新的一条顶替了。',
  gone: '这一条已经不在收件箱里了。',
  unavailable: '现在办不了，这一条没有变。稍后再试。',
  unknown: '不知道办没办成，列表已重新读取，以现在显示的为准。',
  denied: '没有权限处置这一条，或登录已失效。',
}

type Action = readonly [operation: MarkOperation, name: string, glyph: Icon]

/** What a person can do to a notification in the state its marks say: icon buttons, named in their tooltips. */
function actionsOf(entry: Entry): readonly Action[] {
  if (entry.marks.supersededBy !== null) return []
  if (entry.marks.resolved !== null) return [['restore', '恢复', UndoIcon]]
  return [
    ['done', '办完', DoneIcon],
    ['dismiss', '划掉', CloseIcon],
  ]
}

/** The settled state a row names after its source and time; an open one names none. */
function stateOf(entry: Entry): StateLabel | null {
  if (entry.marks.supersededBy !== null) return 'displaced'
  if (entry.marks.resolved !== null)
    return entry.marks.resolved.how === 'done' ? 'handled' : 'dismissed'
  return null
}

/** Strong, not yet seen and still open: the one kind of row that starts with a dot of strong ink. */
const isFresh = (entry: Entry): boolean =>
  entry.level === 'strong' && entry.marks.seenAt === null && isOpen(entry)

const EXTERNAL = '来自系统外面'
const isExternal = (entry: Entry): boolean => entry.external === true

type Cause = Entry['cause']

/** Why a notification reached the person, as it was decided when the send was accepted. */
function causeText(cause: Cause): string {
  switch (cause.kind) {
    case 'named':
      return '直接发给你'
    case 'type-default':
      return '这类通知默认发给你'
    case 'subscription':
      return cause.note === null ? '你订阅了它' : `你订阅了它：${cause.note}`
  }
}

function Detail({
  opened,
  state,
  driver,
  locate,
}: {
  readonly opened: Opened
  readonly state: State
  readonly driver: InboxDriver
  readonly locate: Locate
}): JSX.Element {
  const { view } = opened
  if (view === 'reading') return <LoadingState label="正在读取正文" />
  if (view === 'gone')
    return (
      <InlineNotice tone="neutral" role="status">
        <p>这一条已经不在收件箱里了。</p>
      </InlineNotice>
    )
  if (view === 'unavailable')
    return (
      <InlineNotice
        tone="caution"
        role="status"
        action={{ label: '重试', icon: RetryIcon, onClick: () => driver.reread() }}
      >
        <p>正文现在读不出，稍后再试。</p>
      </InlineNotice>
    )
  const typeLabel = typeLabelOf(state, view.source, view.type)
  const place = view.locator === null ? undefined : locate(view.locator)
  return (
    <div className="notification-detail" {...notificationRowDetail.props}>
      {view.body === '' ? null : (
        <div className="notification-body">
          <Prose text={view.body} unlinked />
        </div>
      )}
      <FactList>
        {typeLabel === undefined ? null : <FactRow term="类型">{typeLabel}</FactRow>}
        <FactRow term="为什么收到">{causeText(view.cause)}</FactRow>
        {isExternal(view) ? <FactRow term="来源">{EXTERNAL}</FactRow> : null}
      </FactList>
      {place === undefined ? null : (
        <Button variant="link" size="compact" className="notification-go" onClick={place.go}>
          {place.name}
        </Button>
      )}
    </div>
  )
}

export type RowDrawer = (entry: Entry, generic: () => ReactNode) => ReactNode

export type EntryRowProps = Readonly<{
  entry: Entry
  /** The source's name for people, from the catalogue; without one the row names no source. */
  source: string | undefined
  state: State
  driver: InboxDriver
  focused?: boolean
  drawn: RowDrawer
  locate: Locate
}>

export function EntryRow(props: EntryRowProps): JSX.Element {
  const { entry, focused = false } = props
  const row = useRef<HTMLLIElement>(null)
  // Found after the first paint, so the row a person was brought to settles once even when it mounts focused.
  const [found, setFound] = useState(false)
  useEffect(() => setFound(focused), [focused])
  useEffect(() => {
    if (!found) return
    row.current?.scrollIntoView({ block: 'nearest' })
    row.current?.querySelector<HTMLElement>('.notification-title')?.focus({ preventScroll: true })
  }, [found])
  useSettleCue(row, found, { disabled: !found })
  const open = props.state.opened?.key === keyOf(entry)
  return (
    <li
      ref={row}
      className="notification-row"
      {...notificationRow.props}
      data-open={open || undefined}
    >
      {props.drawn(entry, () => (
        <RowBody {...props} />
      ))}
    </li>
  )
}

type Until = ReturnType<typeof snoozedUntil>

function RowMeta({ entry, source }: Pick<EntryRowProps, 'entry' | 'source'>) {
  return (
    <p className="notification-meta">
      {source === undefined ? null : `${source} · `}
      <Ago at={encodeInstant(entry.acceptedAt)} />
      {isExternal(entry) ? (
        <>
          {' · '}
          <span>{EXTERNAL}</span>
        </>
      ) : null}
    </p>
  )
}

function RowState({ entry, until }: Pick<EntryRowProps, 'entry'> & { until: Until }) {
  const label = stateOf(entry)
  if (label !== null) return <StateWord state={label} />
  if (until === null) return null
  const at = encodeInstant(until)
  return (
    <span>
      <time dateTime={at}>{formatInstant(at)}</time> 再提醒
    </span>
  )
}

type RowActionsProps = Pick<EntryRowProps, 'entry' | 'driver'> &
  Readonly<{ marking: State['marking'][string] | undefined; snoozed: boolean }>

function RowActions({ entry, driver, marking, snoozed }: RowActionsProps) {
  const key = keyOf(entry)
  return (
    <span className="notification-actions" {...notificationRowActions.props}>
      {actionsOf(entry).map(([operation, name, Glyph]) => (
        <IconButton
          key={operation}
          label={name}
          size="icon-compact"
          aria-busy={marking === operation || undefined}
          onClick={() => driver.mark(key, operation)}
        >
          {marking === operation ? <LoadingIndicator size="sm" /> : <Glyph aria-hidden="true" />}
        </IconButton>
      ))}
      {driver.canSnooze() && isOpen(entry) ? (
        <SnoozeMenu rowKey={key} driver={driver} busy={marking === 'snooze'} snoozed={snoozed} />
      ) : null}
    </span>
  )
}

function RowBody({ entry, source, state, driver, locate }: EntryRowProps): JSX.Element {
  const key = keyOf(entry)
  const marking = state.marking[key]
  const notice = state.notices[key]
  const opened = state.opened?.key === key ? state.opened : null
  const until = snoozedUntil(entry, wallNow())
  return (
    <>
      <div className="notification-head" {...(opened === null && { 'data-glide-row': '' })}>
        <span className="notification-mark">
          {isFresh(entry) ? <span className="notification-dot" aria-hidden="true" /> : null}
        </span>
        <div className="notification-copy">
          <Button
            variant="ghost"
            className="notification-title"
            {...notificationRowTitle.props}
            aria-expanded={opened !== null}
            onClick={() => (opened === null ? driver.open(key) : driver.close())}
          >
            {entry.title}
          </Button>
          <RowMeta entry={entry} source={source} />
        </div>
        <div className="notification-tail">
          <span className="notification-state">
            <RowState entry={entry} until={until} />
          </span>
          <RowActions entry={entry} driver={driver} marking={marking} snoozed={until !== null} />
        </div>
      </div>
      {notice === undefined && opened === null ? null : (
        <div className="notification-more">
          {notice === undefined ? null : (
            <InlineNotice
              tone={
                notice === 'unavailable' ? 'danger' : notice === 'unknown' ? 'unknown' : 'neutral'
              }
              role="status"
            >
              <p>{NOTICE[notice]}</p>
            </InlineNotice>
          )}
          {opened === null ? null : (
            <Detail opened={opened} state={state} driver={driver} locate={locate} />
          )}
        </div>
      )}
    </>
  )
}
