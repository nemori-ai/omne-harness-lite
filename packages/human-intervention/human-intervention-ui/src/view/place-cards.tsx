import type { TenantId } from '@omne-harness/public-contract'
import type { JSX } from 'react'
import type { CardsHub } from '../model/cards-hub.ts'
import { groupAt } from '../model/place-waitings.ts'
import { humanInterventionInbox } from '../parts.ts'
import { CardArea } from './card-area.tsx'
import { useCards, useTenant } from './use-cards.ts'

export type PlaceCardsProps = Readonly<{ hub: CardsHub; tenant: string; place: string | null }>

/** The paper of one place, for a page that shows what waits in each place among other things. */
export function PlaceCards({ hub, tenant: text, place }: PlaceCardsProps): JSX.Element | null {
  const tenant = useTenant(text)
  return tenant === undefined ? null : <Paper hub={hub} tenant={tenant} group={groupAt(place)} />
}

function Paper(props: { hub: CardsHub; tenant: TenantId; group: string }): JSX.Element {
  const { driver, state } = useCards(props.hub, props.tenant)
  return (
    <div className="hitl-inbox" {...humanInterventionInbox.props}>
      <CardArea driver={driver} state={state} group={props.group} />
    </div>
  )
}
