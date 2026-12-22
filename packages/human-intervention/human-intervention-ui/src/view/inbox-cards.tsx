import type { TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { AwaitingIcon, Button, NoticeLine, RetryIcon } from '@omne-harness/ui-kit'
import { useId, useState, type JSX } from 'react'
import { awaitingCount, groupOf, type State } from '../model/cards-machine.ts'
import type { CardsHub } from '../model/cards-hub.ts'
import type { SessionTitles } from '../model/session-titles.ts'
import { CardArea } from './card-area.tsx'
import { groupTitle, NO_TITLES, useSessionTitles } from './session-names.ts'
import { useCards, useTenant } from './use-cards.ts'
import { humanInterventionInbox } from '../parts.ts'

export type InboxCardsProps = Readonly<{
  hub: CardsHub
  tenant: string
  titles?: Reader<SessionTitles>
}>

export const INBOX_CARDS_TITLE = '等你决定'

export function InboxCards(props: InboxCardsProps): JSX.Element | null {
  const tenant = useTenant(props.tenant)
  if (tenant === undefined) return null
  return <Inbox hub={props.hub} tenant={tenant} titles={props.titles ?? NO_TITLES} />
}

/** The sessions that still have something on their paper, in the order of the list. */
function groupsOf(state: State): string[] {
  const items = [
    ...state.entries.map(entry => entry.item),
    ...state.closed.map(c => c.item),
    ...state.recorded.map(held => held.item),
  ]
  return [...new Set(items.map(groupOf))]
}

/** A session's paper folded to one line: what its first card asks, and the way to answer it here. */
function Folded(props: {
  readonly from: string
  readonly asks: State['entries']
  readonly onOpen: () => void
}): JSX.Element {
  const more = props.asks.length - 1
  return (
    <div className="hitl-folded">
      <AwaitingIcon aria-hidden="true" />
      <p>
        {props.asks[0]?.item.card.question.title ?? props.from}
        <span>
          {props.from}
          {more > 0 ? ` · 另有 ${more} 张` : null}
        </span>
      </p>
      <Button variant="link" size="compact" onClick={props.onOpen}>
        去回答
      </Button>
    </div>
  )
}

function Inbox({
  hub,
  tenant,
  titles,
}: {
  readonly hub: CardsHub
  readonly tenant: TenantId
  readonly titles: Reader<SessionTitles>
}): JSX.Element | null {
  const { driver, state } = useCards(hub, tenant)
  const heading = useId()
  const groups = groupsOf(state)
  const [asked, setAsked] = useState<string | null>(null)
  const shown = asked !== null && groups.includes(asked) ? asked : groups[0]
  const named = useSessionTitles(titles, tenant, groups)
  const failed = state.read.kind === 'failed' ? state.read.notice : null
  if (groups.length === 0 && failed === null) return null
  return (
    <section
      className="hitl-inbox"
      role="region"
      aria-labelledby={heading}
      {...humanInterventionInbox.props}
    >
      <h3 className="hitl-inbox-title">
        <span id={heading}>{INBOX_CARDS_TITLE}</span>
        {failed === null ? (
          <>
            {' '}
            <span className="hitl-inbox-count">{awaitingCount(state)}</span>
          </>
        ) : null}
      </h3>
      {failed === null ? null : (
        <NoticeLine
          notice={{ kind: failed.kind, text: `要你决定的事读不出来：${failed.text}` }}
          action={{ label: '重试', icon: RetryIcon, onClick: () => driver.readList() }}
        />
      )}
      {groups.map(group =>
        group === shown ? (
          <section
            key={group}
            className="hitl-group"
            role="region"
            aria-label={groupTitle(group, named)}
          >
            <h4 className="hitl-group-title">{groupTitle(group, named)}</h4>
            <CardArea driver={driver} state={state} group={group} />
          </section>
        ) : (
          <Folded
            key={group}
            from={groupTitle(group, named)}
            asks={state.entries.filter(entry => groupOf(entry.item) === group)}
            onOpen={() => setAsked(group)}
          />
        ),
      )}
    </section>
  )
}
