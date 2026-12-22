import type { TenantId } from '@omne-harness/public-contract'
import {
  AwaitingIcon,
  EmptyState,
  LoadingState,
  PageColumn,
  PageHeader,
  RetryIcon,
  NoticeLine,
} from '@omne-harness/ui-kit'
import type { Reader } from '@omne-harness/shell-contract'
import { useId, useRef, type JSX } from 'react'
import type { CardsDriver } from '../model/cards-driver.ts'
import type { CardsHub } from '../model/cards-hub.ts'
import type { SessionTitles } from '../model/session-titles.ts'
import { groupOf, sheetOf, type Live, type Recorded, type State } from '../model/cards-machine.ts'
import { CardArea } from './card-area.tsx'
import { useFocusHandoff } from './handoff.ts'
import { groupTitle, NO_TITLES, useSessionTitles } from './session-names.ts'
import { ReceiptLines, useReceipts } from './receipts.tsx'
import { useCards, useTenant } from './use-cards.ts'
import { humanInterventionPage, humanInterventionPageGroup } from '../parts.ts'

export type DecisionsPageProps = Readonly<{
  hub: CardsHub
  tenant: string
  titles?: Reader<SessionTitles>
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
  return <Decisions hub={props.hub} tenant={tenant} titles={props.titles} />
}

function Decisions({
  hub,
  tenant,
  titles,
}: {
  readonly hub: CardsHub
  readonly tenant: TenantId
  readonly titles: Reader<SessionTitles> | undefined
}) {
  const { driver, state } = useCards(hub, tenant)
  const heading = useId()
  return (
    <PageColumn className="hitl-decisions" {...humanInterventionPage.props}>
      <PageHeader title="待你决定" titleId={heading} description="Agent 提的问题、要你批准的动作" />
      <LiveLine live={state.live} />
      <Body state={state} driver={driver} heading={heading} tenant={tenant} titles={titles} />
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

function groupsOf(state: State, receipts: readonly Recorded[]): string[] {
  const order = [
    ...state.entries.map(entry => entry.item),
    ...state.closed.map(c => c.item),
    ...state.recorded.map(held => held.item),
    ...receipts.map(held => held.item),
  ]
  return [...new Set(order.map(groupOf))]
}

/** A group keeps the place it had on the page while its paper turns into receipts; new groups come last. */
function inPlace(groups: readonly string[], before: readonly string[]): string[] {
  const at = new Map(before.map((group, index) => [group, index]))
  return groups
    .map((group, index) => ({ group, rank: at.get(group) ?? before.length + index }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ group }) => group)
}

/** The page heading takes the focus when no paper is left to take it. */
function focusHeading(heading: string): void {
  const title = document.getElementById(heading)
  if (title === null) return
  title.tabIndex = -1
  title.focus({ preventScroll: true })
}

function Body({
  state,
  driver,
  heading,
  tenant,
  titles,
}: {
  readonly state: State
  readonly driver: CardsDriver
  readonly heading: string
  readonly tenant: TenantId
  readonly titles: Reader<SessionTitles> | undefined
}) {
  const read = state.read
  const receipts = useReceipts(state)
  const order = useRef<readonly string[]>([])
  const groups = inPlace(groupsOf(state, receipts), order.current)
  order.current = [...order.current, ...groups.filter(group => !order.current.includes(group))]
  const named = useSessionTitles(titles ?? NO_TITLES, tenant, groups)
  const host = useRef<HTMLDivElement>(null)
  useFocusHandoff(host, () => focusHeading(heading))
  return (
    <>
      {read.kind === 'failed' ? (
        <NoticeLine
          notice={read.notice}
          action={{ label: '重试', icon: RetryIcon, onClick: () => driver.readList() }}
        />
      ) : null}
      {read.kind === 'read' && read.partial ? (
        <NoticeLine
          notice={{ kind: 'unavailable', text: '列表不全：有的来源暂时读不出，这里没有列全。' }}
        />
      ) : null}
      {groups.length > 0 ? (
        <div className="hitl-groups" ref={host}>
          {groups.map(group => {
            const sheet = sheetOf(state, group)
            const left =
              sheet.entries.length + sheet.closed.length + sheet.recorded.length === 0
                ? receipts.filter(held => groupOf(held.item) === group)
                : []
            return (
              <section
                key={group}
                className="hitl-group"
                {...humanInterventionPageGroup.props}
                role="region"
                aria-label={groupTitle(group, named)}
              >
                <h3 className="hitl-group-title">
                  {group === '' ? null : <span className="hitl-group-from">来自会话 </span>}
                  {groupTitle(group, named)}
                </h3>
                {left.length > 0 ? (
                  <ReceiptLines receipts={left} />
                ) : (
                  <CardArea driver={driver} state={state} group={group} />
                )}
              </section>
            )
          })}
        </div>
      ) : read.kind === 'read' ? (
        <EmptyState
          icon={AwaitingIcon}
          title="待答的问题会在这里等你。"
          hint="到了，导航里会写一个数，不用守着这一页。"
        />
      ) : read.kind === 'failed' ? null : (
        <LoadingState label="正在读取……" />
      )}
    </>
  )
}
