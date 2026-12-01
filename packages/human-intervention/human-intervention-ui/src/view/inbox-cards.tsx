import type { TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { NoticeLine, RetryIcon } from '@omne-harness/ui-kit'
import { useId, type JSX } from 'react'
import { groupOf, type State } from '../model/cards-machine.ts'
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
      <h3 id={heading} className="hitl-inbox-title">
        {INBOX_CARDS_TITLE}
      </h3>
      {failed === null ? null : (
        <NoticeLine
          notice={{ kind: failed.kind, text: `要你决定的事读不出来：${failed.text}` }}
          action={{ label: '重试', icon: RetryIcon, onClick: () => driver.readList() }}
        />
      )}
      {groups.map(group => (
        <section
          key={group}
          className="hitl-group"
          role="region"
          aria-label={groupTitle(group, named)}
        >
          <h4 className="hitl-group-title">{groupTitle(group, named)}</h4>
          <CardArea driver={driver} state={state} group={group} />
        </section>
      ))}
    </section>
  )
}
