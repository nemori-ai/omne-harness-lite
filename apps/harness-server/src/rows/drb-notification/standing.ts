import { tenantIdSchema, type DrbServices, type Unsettled } from '@omne-harness/drb-contract'
import {
  standingItemsSchema,
  type StandingItem,
  type StandingRead,
} from '@omne-harness/notification-contract'
import type { StaticContribution } from '@omne-harness/runtime-context-contract'
import { standingBlock, standingItemsBinding } from '../notification/standing.ts'
import { DRB_SOURCE, DRB_UNSETTLED, DRB_UNSETTLED_KEY } from './source.ts'

const TITLE_MAX = 200
/** A title too long for an item ends in an ellipsis, so it does not read as whole. */
const clipped = (text: string) => {
  const letters = [...text]
  return letters.length <= TITLE_MAX ? text : `${letters.slice(0, TITLE_MAX - 1).join('')}…`
}

/** One standing item per DRB whose settle is not finished, since its earliest settle kept. */
export function unsettledItems(drbs: readonly Unsettled[]): readonly StandingItem[] {
  return standingItemsSchema.parse(
    drbs.map(({ drb, title, roles, since }) => ({
      id: `${DRB_SOURCE}/${drb}/${DRB_UNSETTLED}`,
      source: DRB_SOURCE,
      type: DRB_UNSETTLED,
      subject: drb,
      title: clipped(`「${title}」收尾没收完：还差 ${roles.join('，')}`),
      locator: { kind: 'drb', ref: drb },
      since,
    })),
  )
}

/** 收尾没收完 of a tenant as a block bound to Notification's need; not known while DRB cannot be read. */
export function unsettledContribution(services: () => DrbServices | undefined): StaticContribution {
  const read = async (tenant: string): Promise<StandingRead> => {
    const owner = tenantIdSchema.safeParse(tenant)
    const close = services()?.close
    if (!owner.success || close === undefined) return { kind: 'unknown' }
    const answer = await close
      .unsettled({ tenant: owner.data, principal: null })
      .catch(() => undefined)
    if (answer?.kind !== 'done') return { kind: 'unknown' }
    return { kind: 'ok', items: unsettledItems(answer.value) }
  }
  return Object.freeze({
    blocks: [standingBlock(DRB_UNSETTLED_KEY, read)],
    needs: [standingItemsBinding(DRB_UNSETTLED_KEY)],
  })
}
