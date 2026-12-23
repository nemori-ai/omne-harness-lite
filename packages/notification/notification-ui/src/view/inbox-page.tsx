import type { TenantId } from '@omne-harness/public-contract'
import {
  EmptyState,
  GlideMenu,
  IconButton,
  InlineNotice,
  LoadingState,
  PageColumn,
  PageHeader,
  RetryIcon,
  Segmented,
  MailIcon,
  SettingsIcon,
} from '@omne-harness/ui-kit'
import { useState, type JSX, type ReactNode } from 'react'
import type { InboxDriver } from '../model/inbox-driver.ts'
import type { InboxHub } from '../model/inbox-hub.ts'
import type { SessionTitles } from '../model/sessions.ts'
import type { Reader } from '@omne-harness/shell-contract'
import {
  keyOf,
  labelOf,
  sectionsOf,
  type Entry,
  type Filter,
  type State,
} from '../model/inbox-machine.ts'
import { EntryRow, type RowDrawer } from './entry-row.tsx'
import { useInbox, useTenant } from './use-inbox.ts'
import type { ObjectPicker } from './pane.ts'
import { PreferencesBlock } from './preferences-block.tsx'
import { SectionTitle } from './section-title.tsx'
import { StandingSection, type Locate } from './standing-section.tsx'
import {
  notificationPage,
  notificationPageFilter,
  notificationPageGroup,
  notificationPreferencesToggle,
} from '../parts.ts'

const OWN_ROW: RowDrawer = (_entry, generic) => generic()
const NO_PICKER: ObjectPicker = (_source, _subject, none) => none()
const NOWHERE: Locate = () => undefined

export type InboxPageProps = Readonly<{
  hub: InboxHub
  tenant: string
  /** The sections other domains put into the panel, already laid out by the module. */
  sections?: ReactNode
  /** The key of the notification the page was brought up on, such as from a toast. */
  focus?: string
  /** What draws the inside of a row; `generic` is the row the page draws itself. */
  row?: RowDrawer
  /** What draws a source's picker of one object; a source with none can only be subscribed to as a whole. */
  picker?: ObjectPicker
  /** Where the titles of the tenant's sessions are read, to name the session of an agent's subscriptions. */
  titles?: Reader<SessionTitles> | undefined
  /** Where the locator of a thing still open leads; without it the locator is written as text. */
  locate?: Locate
}>

const FILTERS = [
  { value: 'unresolved', label: '未了结' },
  { value: 'all', label: '全部' },
] as const satisfies readonly { value: Filter; label: string }[]

export function InboxPage(props: InboxPageProps): JSX.Element {
  const tenant = useTenant(props.tenant)
  if (tenant === undefined)
    return (
      <PageColumn className="notification-page" {...notificationPage.props}>
        <InlineNotice tone="danger" role="alert">
          <p>读不出当前账户，这一页打不开。重新登录再试。</p>
        </InlineNotice>
      </PageColumn>
    )
  return (
    <Inbox
      hub={props.hub}
      tenant={tenant}
      tenantText={props.tenant}
      sections={props.sections}
      focus={props.focus}
      row={props.row ?? OWN_ROW}
      picker={props.picker ?? NO_PICKER}
      titles={props.titles}
      locate={props.locate ?? NOWHERE}
    />
  )
}

type InboxProps = Readonly<{
  hub: InboxHub
  tenant: TenantId
  tenantText: string
  sections: ReactNode
  focus: string | undefined
  row: RowDrawer
  picker: ObjectPicker
  titles: Reader<SessionTitles> | undefined
  locate: Locate
}>

function Inbox(props: InboxProps): JSX.Element {
  const { hub, tenant, sections, focus, row } = props
  const { driver, state } = useInbox(hub, tenant)
  const [preferences, setPreferences] = useState(false)
  return (
    <PageColumn className="notification-page" {...notificationPage.props}>
      <PageHeader
        title="通知"
        actions={
          <>
            {preferences ? null : (
              <div className="notification-scope" {...notificationPageFilter.props}>
                <Segmented
                  label="显示哪些通知"
                  value={state.filter}
                  options={FILTERS}
                  onValueChange={filter => driver.filter(filter)}
                />
              </div>
            )}
            <IconButton
              label="订阅与提醒"
              aria-pressed={preferences}
              onClick={() => setPreferences(open => !open)}
              {...notificationPreferencesToggle.props}
            >
              <SettingsIcon />
            </IconButton>
          </>
        }
      />
      <div className="notification-column">
        {preferences ? (
          <>
            <SectionTitle title="订阅与提醒" />
            <PreferencesBlock
              hub={hub}
              tenant={tenant}
              tenantText={props.tenantText}
              picker={props.picker}
              titles={props.titles}
            />
          </>
        ) : (
          <>
            <LiveLine state={state} />
            <div className="notification-others">{sections}</div>
            <StandingSection
              driver={hub.standing(tenant)}
              readAgain={state.read}
              sourceLabel={source => labelOf(state, source)}
              locate={props.locate}
            />
            <Body state={state} driver={driver} focus={focus} row={row} locate={props.locate} />
          </>
        )}
      </div>
    </PageColumn>
  )
}

const refused = (state: State): boolean =>
  state.live.kind === 'denied' || (state.read.kind === 'failed' && state.read.reason === 'denied')

function LiveLine({ state }: { readonly state: State }): JSX.Element | null {
  if (refused(state))
    return (
      <InlineNotice tone="neutral" role="status">
        <p>没有权限看这个收件箱，或登录已失效。</p>
      </InlineNotice>
    )
  if (state.live.kind === 'retrying')
    return (
      <InlineNotice tone="neutral" role="status">
        <p>更新暂时连不上，列表可能不是最新的，正在重连。</p>
      </InlineNotice>
    )
  return null
}

type BodyProps = Readonly<{
  state: State
  driver: InboxDriver
  focus: string | undefined
  row: RowDrawer
  locate: Locate
}>

function Section({
  title,
  entries,
  state,
  driver,
  focus,
  row,
  locate,
}: BodyProps & { title: string; entries: readonly Entry[] }) {
  if (entries.length === 0) return null
  return (
    <section
      className="notification-section"
      role="region"
      aria-label={title}
      {...notificationPageGroup.props}
    >
      <SectionTitle title={title} count={entries.length} />
      <GlideMenu>
        <ul className="notification-list">
          {entries.map(entry => (
            <EntryRow
              key={keyOf(entry)}
              entry={entry}
              source={labelOf(state, entry.source)}
              state={state}
              driver={driver}
              focused={keyOf(entry) === focus}
              drawn={row}
              locate={locate}
            />
          ))}
        </ul>
      </GlideMenu>
    </section>
  )
}

function Body({ state, driver, focus, row, locate }: BodyProps): JSX.Element {
  const { read } = state
  const { open, settled } = sectionsOf(state)
  const empty = open.length + settled.length === 0
  return (
    <>
      {read.kind === 'failed' && read.reason === 'unavailable' ? (
        <InlineNotice
          tone="caution"
          role="status"
          action={{ label: '重试', icon: RetryIcon, onClick: () => driver.refresh() }}
        >
          <p>{empty ? '收件箱现在读不出。' : '收件箱现在读不出，下面是上一次读到的。'}</p>
        </InlineNotice>
      ) : null}
      {read.kind === 'ready' && read.more ? (
        <InlineNotice tone="caution" role="status">
          <p>通知太多，这里没有列全。</p>
        </InlineNotice>
      ) : null}
      <Section
        title="未了结"
        entries={open}
        state={state}
        driver={driver}
        focus={focus}
        row={row}
        locate={locate}
      />
      <Section
        title="已了结"
        entries={settled}
        state={state}
        driver={driver}
        focus={focus}
        row={row}
        locate={locate}
      />
      {!empty ? null : read.kind === 'ready' ? (
        <EmptyState
          icon={MailIcon}
          role="status"
          className="notification-none"
          title={state.filter === 'all' ? '还没有通知' : '没有未了结的通知'}
        />
      ) : read.kind === 'failed' ? null : (
        <LoadingState label="正在读取通知" />
      )}
    </>
  )
}
