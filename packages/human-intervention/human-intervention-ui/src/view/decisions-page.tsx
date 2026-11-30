import type { TenantId } from '@omne-harness/public-contract'
import {
  AwaitingIcon,
  EmptyState,
  LoadingState,
  PageColumn,
  PageHeader,
  RetryIcon,
} from '@omne-harness/ui-kit'
import type { Reader } from '@omne-harness/shell-contract'
import { useEffect, useId, useRef, useState, useSyncExternalStore, type JSX } from 'react'
import type { CardsDriver } from '../model/cards-driver.ts'
import type { CardsHub } from '../model/cards-hub.ts'
import type { SessionTitles } from '../model/session-titles.ts'
import { groupOf, sheetOf, type Live, type Recorded, type State } from '../model/cards-machine.ts'
import { CardArea } from './card-area.tsx'
import { useFocusHandoff } from './handoff.ts'
import { NoticeLine } from './notice.tsx'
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
        <NoticeLine notice={{ kind: 'refused', text: '外壳给的租户读不懂，这一页不能工作。' }} />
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

const SHOWN_SESSION = 12
const UNTITLED_SHOWN = 8
const NO_TITLES: Reader<SessionTitles> = { get: () => undefined, subscribe: () => () => undefined }

/** A group is named by its session's title; untitled, the way the session list names it; unknown, by its reference. */
function groupTitle(group: string, titles: ReadonlyMap<string, string | null>): string {
  if (group === '') return '不属于会话的问题'
  const title = titles.get(group)
  if (title === null) return `未命名的会话 ${group.slice(0, UNTITLED_SHOWN)}`
  if (title !== undefined) return title
  return `会话 ${group.length > SHOWN_SESSION ? `${group.slice(0, SHOWN_SESSION)}…` : group}`
}

/** The titles of the groups' sessions, read again whenever the set of groups changes. */
function useSessionTitles(
  titles: Reader<SessionTitles>,
  tenant: TenantId,
  groups: readonly string[],
): ReadonlyMap<string, string | null> {
  const source = useSyncExternalStore(titles.subscribe, titles.get)
  const [known, setKnown] = useState<ReadonlyMap<string, string | null>>(new Map())
  const asked = groups.filter(group => group !== '').join('\n')
  useEffect(() => {
    if (source === undefined || asked === '') return undefined
    let gone = false
    source.read(tenant, asked.split('\n')).then(
      read => {
        if (!gone) setKnown(current => new Map([...current, ...read]))
      },
      () => undefined,
    )
    return () => {
      gone = true
    }
  }, [source, tenant, asked])
  return known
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
                <h3 className="hitl-group-title">{groupTitle(group, named)}</h3>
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
        <EmptyState icon={AwaitingIcon} title="待答的问题会在这里等你。" />
      ) : read.kind === 'failed' ? null : (
        <LoadingState label="正在读取……" />
      )}
    </>
  )
}
