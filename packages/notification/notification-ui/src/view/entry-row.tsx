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
  OpenIcon,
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
  unknown: '不确定有没有办成，正在重新读取列表。',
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
type Scope = Extract<Cause, { kind: 'subscription' }>['scope']

function scopeText(scope: Scope): string {
  switch (scope.kind) {
    case 'all':
      return '这一类的全部'
    case 'subject':
      return `对象是 ${scope.equals}`
    case 'subject-prefix':
      return `对象以 ${scope.prefix} 开头`
  }
}

/** Why a notification reached the person, as it was decided when the send was accepted. */
function causeText(cause: Cause): string {
  switch (cause.kind) {
    case 'named':
      return '点名发给你'
    case 'type-default':
      return '这类事件缺省发给你'
    case 'subscription': {
      const matched = `命中了你的订阅（${scopeText(cause.scope)}）`
      return cause.note === null ? matched : `${matched}。备注：${cause.note}`
    }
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
  if (view === 'reading') return <LoadingState label="正在读取……" />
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
  return (
    <div className="notification-detail" {...notificationRowDetail.props}>
      <FactList>
        {view.subject === null ? null : <FactRow term="对象">{view.subject}</FactRow>}
        <FactRow term="类型">
          {typeLabel ?? <code className="notification-code">{view.type}</code>}
        </FactRow>
        {view.locator === null ? null : (
          <FactRow term="去处">
            <Whereabouts locator={view.locator} locate={locate} />
          </FactRow>
        )}
        <FactRow term="缘由">{causeText(view.cause)}</FactRow>
        {isExternal(view) ? <FactRow term="来源">{EXTERNAL}</FactRow> : null}
      </FactList>
      {view.body === '' ? (
        <p className="notification-quiet">这一条没有正文。</p>
      ) : (
        <div className="notification-body">
          <Prose text={view.body} unlinked />
        </div>
      )}
    </div>
  )
}

function Whereabouts({
  locator,
  locate,
}: {
  readonly locator: NonNullable<Parameters<Locate>[0]>
  readonly locate: Locate
}): JSX.Element {
  const go = locate(locator)
  if (go === undefined)
    return (
      <>
        {locator.kind} <code className="notification-code">{locator.ref}</code>
      </>
    )
  return (
    <IconButton label="到那里去看" size="icon-compact" onClick={go}>
      <OpenIcon aria-hidden="true" />
    </IconButton>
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
      {...(open && { 'data-glide-row': '', 'data-selected': 'true' })}
    >
      {props.drawn(entry, () => (
        <RowBody {...props} />
      ))}
    </li>
  )
}

type Until = ReturnType<typeof snoozedUntil>

function RowMeta(props: Pick<EntryRowProps, 'entry' | 'source'> & { until: Until }) {
  const { entry, source, until } = props
  const label = stateOf(entry)
  return (
    <p className="notification-meta">
      {source === undefined ? null : `${source} · `}
      <Ago at={encodeInstant(entry.acceptedAt)} />
      {label === null ? null : (
        <>
          {' · '}
          <StateWord state={label} />
        </>
      )}
      {isExternal(entry) ? (
        <>
          {' · '}
          <span>{EXTERNAL}</span>
        </>
      ) : null}
      {until === null ? null : (
        <>
          {' · 稍后再提醒 · '}
          <time dateTime={encodeInstant(until)}>{formatInstant(encodeInstant(until))}</time>
        </>
      )}
    </p>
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
          <RowMeta entry={entry} source={source} until={until} />
        </div>
        <RowActions entry={entry} driver={driver} marking={marking} snoozed={until !== null} />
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
