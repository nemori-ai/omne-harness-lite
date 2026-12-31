import type { TenantId } from '@omne-harness/public-contract'
import {
  EmptyState,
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
import { useRef, useState, type JSX, type RefObject } from 'react'
import { blocksOf, type Block, type Thing } from '../model/blocks.ts'
import type { InboxDriver } from '../model/inbox-driver.ts'
import type { InboxHub } from '../model/inbox-hub.ts'
import type { SessionTitles } from '../model/sessions.ts'
import type { Reader } from '@omne-harness/shell-contract'
import { sectionsOf, type Filter, type State } from '../model/inbox-machine.ts'
import type { Standing } from '../model/standing.ts'
import { Blocks } from './blocks.tsx'
import type { RowDrawer } from './entry-row.tsx'
import { useInbox, useTenant } from './use-inbox.ts'
import type { ObjectPicker } from './pane.ts'
import { PreferencesBlock } from './preferences-block.tsx'
import { SectionTitle } from './section-title.tsx'
import { useSessionTitles } from './session-titles.ts'
import { useStanding, type Locate } from './standing-rows.tsx'
import { NO_WAITING, useWaitings, type Told, type WaitingOffer } from './use-waitings.ts'
import {
  notificationPage,
  notificationPageFilter,
  notificationPreferencesToggle,
} from '../parts.ts'

const OWN_ROW: RowDrawer = (_entry, generic) => generic()
const NO_PICKER: ObjectPicker = (_source, _subject, none) => none()
const NOWHERE: Locate = () => undefined

export type InboxPageProps = Readonly<{
  hub: InboxHub
  tenant: string
  offer?: WaitingOffer
  /** The key of the notification the page was brought up on, such as from a toast. */
  focus?: string
  /** What draws the inside of a row; `generic` is the row the page draws itself. */
  row?: RowDrawer
  /** What draws a source's picker of one object; a source with none can only be subscribed to as a whole. */
  picker?: ObjectPicker
  /** Where the titles of the tenant's sessions are read, to name a block and the session of an agent's subscriptions. */
  titles?: Reader<SessionTitles> | undefined
  /** Where the locator of a thing still open leads; without it the locator is written as text. */
  locate?: Locate
  openPlace?: ((place: string) => void) | undefined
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
      offer={props.offer ?? NO_WAITING}
      focus={props.focus}
      row={props.row ?? OWN_ROW}
      picker={props.picker ?? NO_PICKER}
      titles={props.titles}
      locate={props.locate ?? NOWHERE}
      openPlace={props.openPlace}
    />
  )
}

type InboxProps = Readonly<{
  hub: InboxHub
  tenant: TenantId
  tenantText: string
  offer: WaitingOffer
  focus: string | undefined
  row: RowDrawer
  picker: ObjectPicker
  titles: Reader<SessionTitles> | undefined
  locate: Locate
  openPlace: ((place: string) => void) | undefined
}>

function Inbox(props: InboxProps): JSX.Element {
  const { hub, tenant } = props
  const page = useRef<HTMLDivElement>(null)
  const { driver, state } = useInbox(hub, tenant)
  const [preferences, setPreferences] = useState(false)
  return (
    <PageColumn ref={page} className="notification-page" {...notificationPage.props}>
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
            <Body {...props} state={state} driver={driver} page={page} />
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

/** What is on the page whole: from the first answer of a filter on, reading again changes no order. */
function useReading(state: State, standing: Standing, told: readonly Told[]): string | null {
  const met = useRef<Filter | null>(null)
  if (state.read.kind === 'ready' || state.read.kind === 'failed') met.current = state.filter
  const arriving =
    standing.kind === 'idle' || told.some(({ waitings }) => waitings.kind === 'reading')
  return met.current !== state.filter || arriving ? null : state.filter
}

function thingsOf(state: State, standing: Standing, told: readonly Told[]): readonly Thing[] {
  const { open, settled } = sectionsOf(state)
  return [
    ...told.flatMap(({ from, waitings }) =>
      waitings.kind === 'reading'
        ? []
        : (waitings.places ?? []).map(each => ({ kind: 'waiting' as const, from, told: each })),
    ),
    ...(standing.kind === 'read'
      ? standing.items.map(item => ({ kind: 'standing' as const, item }))
      : []),
    ...[...open, ...settled].map(entry => ({ kind: 'entry' as const, entry })),
  ]
}

const placesIn = (blocks: readonly Block[]): readonly string[] =>
  blocks.flatMap(({ place }) => (place === null ? [] : [place]))

type BodyProps = Readonly<{
  hub: InboxHub
  tenant: TenantId
  tenantText: string
  state: State
  driver: InboxDriver
  page: RefObject<HTMLElement | null>
  offer: WaitingOffer
  titles: Reader<SessionTitles> | undefined
  openPlace: ((place: string) => void) | undefined
  focus: string | undefined
  row: RowDrawer
  locate: Locate
}>

function Body(props: BodyProps): JSX.Element {
  const { hub, tenant, tenantText, state, driver, offer } = props
  const standings = hub.standing(tenant)
  const standing = useStanding(standings, state.read)
  const told = useWaitings(offer, tenantText)
  const reading = useReading(state, standing, told)
  const things = thingsOf(state, standing, told)
  const blocks = blocksOf(things)
  const titles = useSessionTitles(props.titles, tenantText, placesIn(blocks))
  const { read } = state
  return (
    <>
      {told.map(({ from, waitings }) =>
        waitings.kind === 'unreadable' ? (
          <Unread key={from.id} why={waitings.why} again={waitings.again} />
        ) : null,
      )}
      {standing.kind === 'unreadable' ? (
        <Unread why="要你处理的事现在读不出。" again={standings.read} />
      ) : null}
      <InboxStanding
        read={read}
        showsLast={things.some(({ kind }) => kind === 'entry')}
        again={() => driver.refresh()}
      />
      <Blocks
        blocks={blocks}
        reading={reading}
        page={props.page}
        titles={titles}
        openPlace={props.openPlace}
        offer={offer}
        state={state}
        driver={driver}
        focus={props.focus}
        row={props.row}
        locate={props.locate}
      />
      {blocks.length > 0 ? null : <Nothing state={state} />}
    </>
  )
}

function InboxStanding({
  read,
  showsLast,
  again,
}: Readonly<{ read: BodyProps['state']['read']; showsLast: boolean; again: () => void }>) {
  if (read.kind === 'failed' && read.reason === 'unavailable')
    return (
      <Unread
        why={showsLast ? '收件箱现在读不出，下面是上一次读到的。' : '收件箱现在读不出。'}
        again={again}
      />
    )
  if (read.kind !== 'ready' || !read.more) return null
  return (
    <InlineNotice tone="caution" role="status">
      <p>通知太多，这里没有列全。</p>
    </InlineNotice>
  )
}

function Nothing({ state }: Readonly<{ state: BodyProps['state'] }>) {
  if (state.read.kind === 'failed') return null
  if (state.read.kind !== 'ready') return <LoadingState label="正在读取通知" />
  const title = state.filter === 'all' ? '还没有通知' : '没有未了结的通知'
  return <EmptyState icon={MailIcon} role="status" title={title} />
}

function Unread({ why, again }: Readonly<{ why: string; again: () => void }>): JSX.Element {
  return (
    <InlineNotice
      tone="caution"
      role="status"
      action={{ label: '重试', icon: RetryIcon, onClick: again }}
    >
      <p>{why}</p>
    </InlineNotice>
  )
}
