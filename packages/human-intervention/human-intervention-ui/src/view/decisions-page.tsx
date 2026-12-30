import type { TenantId } from '@omne-harness/public-contract'
import {
  AwaitingIcon,
  EmptyState,
  LoadingState,
  PageColumn,
  PageHeader,
  PlaceBlock,
  RetryIcon,
  NoticeLine,
  PartialNotice,
  placeName,
  placesOf,
  useSteadyPlaces,
} from '@omne-harness/ui-kit'
import type { Reader } from '@omne-harness/shell-contract'
import { useId, useRef, type JSX, type RefObject } from 'react'
import type { CardsDriver } from '../model/cards-driver.ts'
import type { CardsHub } from '../model/cards-hub.ts'
import type { SessionTitles } from '../model/session-titles.ts'
import { groupOf, sheetOf, type Live, type Recorded, type State } from '../model/cards-machine.ts'
import { groupAt, placeOf, placesWaiting, type PlaceCardsTold } from '../model/place-waitings.ts'
import { CardArea } from './card-area.tsx'
import { useFocusHandoff } from './handoff.ts'
import { NO_TITLES, useSessionTitles } from './session-names.ts'
import { ReceiptLines, useReceipts } from './receipts.tsx'
import { useCards, useTenant } from './use-cards.ts'
import { humanInterventionPage, humanInterventionPageGroup } from '../parts.ts'

export type DecisionsPageProps = Readonly<{
  hub: CardsHub
  tenant: string
  titles?: Reader<SessionTitles>
  /** Goes to the conversation of a block. */
  openPlace?: ((place: string) => void) | undefined
}>

export function DecisionsPage(props: DecisionsPageProps): JSX.Element {
  const tenant = useTenant(props.tenant)
  if (tenant === undefined)
    return (
      <PageColumn className="hitl-decisions" {...humanInterventionPage.props}>
        <NoticeLine
          notice={{ kind: 'refused', text: '读不出当前账户，这一页打不开。重新登录再试。' }}
        />
      </PageColumn>
    )
  return <Decisions {...props} tenant={tenant} />
}

type DecisionsProps = Omit<DecisionsPageProps, 'tenant'> & Readonly<{ tenant: TenantId }>

function Decisions(props: DecisionsProps): JSX.Element {
  const { driver, state } = useCards(props.hub, props.tenant)
  const heading = useId()
  const page = useRef<HTMLDivElement>(null)
  return (
    <PageColumn ref={page} className="hitl-decisions" {...humanInterventionPage.props}>
      <PageHeader title="待你决定" titleId={heading} description="Agent 提的问题、要你批准的动作" />
      <LiveLine live={state.live} />
      <Body {...props} state={state} driver={driver} heading={heading} page={page} />
    </PageColumn>
  )
}

function LiveLine({ live }: { readonly live: Live }) {
  if (live.kind === 'retrying')
    return (
      <NoticeLine
        notice={{
          kind: 'unknown',
          text: '更新暂时连不上，列表可能不是最新的，正在重连。',
        }}
      />
    )
  if (live.kind === 'denied')
    return <NoticeLine notice={{ kind: 'unknown', text: '没有权限接收更新，或登录已失效。' }} />
  return null
}

/** The places on the page: those with a paper, and those whose answers were just taken and still show it. */
function placesShown(state: State, receipts: readonly Recorded[]): readonly PlaceCardsTold[] {
  const waiting = placesWaiting(state)
  const known = new Set(waiting.map(({ place }) => place))
  const left = new Set(receipts.map(({ item }) => placeOf(groupOf(item))))
  return [
    ...waiting,
    ...[...left]
      .filter(place => !known.has(place))
      .map(place => ({ place, count: 0, at: 0, line: '' })),
  ]
}

/** The page heading takes the focus when no paper is left to take it. */
function focusHeading(heading: string): void {
  const title = document.getElementById(heading)
  if (title === null) return
  title.tabIndex = -1
  title.focus({ preventScroll: true })
}

type BodyProps = DecisionsProps &
  Readonly<{
    state: State
    driver: CardsDriver
    heading: string
    page: RefObject<HTMLElement | null>
  }>

function Body(props: BodyProps): JSX.Element {
  const { state, driver, heading, tenant, titles, openPlace, page } = props
  const { read } = state
  const receipts = useReceipts(state)
  const met = useRef(false)
  if (read.kind === 'read' || read.kind === 'failed') met.current = true
  const placed = placesOf(placesShown(state, receipts), ({ place, count, at }) => ({
    place,
    waits: count > 0,
    pressing: false,
    at,
  }))
  const { groups, isOpen, setOpen } = useSteadyPlaces(placed, met.current ? 'all' : null, page)
  const named = useSessionTitles(
    titles ?? NO_TITLES,
    tenant,
    groups.map(({ place }) => groupAt(place)),
  )
  const host = useRef<HTMLDivElement>(null)
  useFocusHandoff(
    host,
    () => focusHeading(heading),
    paper => {
      const group = paper.closest<HTMLElement>('[data-place]')?.dataset['place']
      if (group !== undefined) setOpen(placeOf(group), true)
    },
  )
  return (
    <>
      {read.kind === 'failed' ? (
        <NoticeLine
          notice={read.notice}
          action={{ label: '重试', icon: RetryIcon, onClick: () => driver.readList() }}
        />
      ) : null}
      {read.kind === 'read' && read.partial ? <PartialNotice /> : null}
      {groups.length > 0 ? (
        <div className="hitl-places" ref={host}>
          {groups.map(({ place, things }) => (
            <PlaceBlock
              key={JSON.stringify(place)}
              {...humanInterventionPageGroup.props}
              data-place={groupAt(place)}
              name={placeName(place, named)}
              line={lineOf(things[0])}
              fresh={0}
              waiting={things[0]?.count ?? 0}
              open={isOpen(place)}
              onOpenChange={open => setOpen(place, open)}
              go={wayTo(place, named, openPlace)}
            >
              <Inside driver={driver} state={state} group={groupAt(place)} receipts={receipts} />
            </PlaceBlock>
          ))}
        </div>
      ) : (
        <Nothing read={read.kind} />
      )}
    </>
  )
}

function lineOf(told: PlaceCardsTold | undefined): string | null {
  if (told === undefined) return null
  return told.count < 2 ? told.line : `${told.line}　另有 ${told.count - 1} 件`
}

/** The button to a conversation, where the page knows how to go there and the conversation is one it can name. */
function wayTo(
  place: string | null,
  named: ReadonlyMap<string, string | null>,
  openPlace: DecisionsProps['openPlace'],
) {
  if (place === null || openPlace === undefined || !named.has(place)) return undefined
  return { name: '去这段对话', go: () => openPlace(place) }
}

/** What the page says while no conversation has anything on it. A list that could not be read was told above. */
function Nothing({ read }: { readonly read: State['read']['kind'] }): JSX.Element | null {
  if (read === 'failed') return null
  return read === 'read' ? (
    <EmptyState
      icon={AwaitingIcon}
      title="待答的问题会在这里等你。"
      hint="到了，导航里会写一个数，不用守着这一页。"
    />
  ) : (
    <LoadingState label="正在读取……" />
  )
}

/** The paper of a block, or for a moment what was answered on it. */
function Inside({
  driver,
  state,
  group,
  receipts,
}: Readonly<{
  driver: CardsDriver
  state: State
  group: string
  receipts: readonly Recorded[]
}>): JSX.Element {
  const { entries, closed, recorded } = sheetOf(state, group)
  const left =
    entries.length + closed.length + recorded.length === 0
      ? receipts.filter(held => groupOf(held.item) === group)
      : []
  return left.length > 0 ? (
    <ReceiptLines receipts={left} />
  ) : (
    <CardArea driver={driver} state={state} group={group} />
  )
}
