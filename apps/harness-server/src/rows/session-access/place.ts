import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { DrbTargets, WorkspaceTargets } from '@omne-harness/session-access'
import type { SessionPlace, WorkSnapshot } from '@omne-harness/session-contract'
import { drbTargets } from '../drb-session/targets.ts'
import { marksCarriedBy } from '../session-ad03/working-directory.ts'
import { workspaceTargets } from './workspace-targets.ts'

export type PlaceTargets = Readonly<{
  workspaces(): WorkspaceTargets | undefined
  drbs(): DrbTargets | undefined
}>
type Asking = Readonly<{ principal: unknown; tenant: TenantId }>
export type CheckedPlace =
  | Readonly<{
      kind: 'read'
      value:
        | Readonly<{ kind: 'usable'; place: SessionPlace }>
        | Readonly<{ kind: 'unusable'; detail: string }>
    }>
  | Readonly<{ kind: 'unavailable' }>

const UNAVAILABLE = { kind: 'unavailable' } as const
const REASONS = {
  'not-permitted': 'it is not there, or this tenant may not use it',
  'instance-unavailable': 'its directory is not available',
  'not-in-use': 'it was released',
} as const
const usable = (place: SessionPlace) =>
  ({ kind: 'read', value: { kind: 'usable', place } }) as const
const unusable = (what: string, reason: keyof typeof REASONS) =>
  ({ kind: 'read', value: { kind: 'unusable', detail: `${what}: ${REASONS[reason]}` } }) as const

/** Whether a session of this tenant can be made at a place now, judged by the owner of what it selects; the evidence of the place is the owner's of this moment. */
export async function checkedPlaceWith(
  targets: PlaceTargets,
  asking: Asking,
  place: SessionPlace,
): Promise<CheckedPlace> {
  const asked = { principal: asking.principal as Principal, tenant: asking.tenant }
  const { workspace, workspaceAttachment: attachment, drb } = place
  if (drb !== undefined) {
    const check = await targets.drbs()?.check({ ...asked, drb: drb.drb })
    if (check === undefined || check.kind === 'unavailable') return UNAVAILABLE
    return check.kind === 'refused'
      ? unusable(`the DRB ${drb.drb}`, check.reason)
      : usable({ ...place, drb: check.selected, attached: check.attached })
  }
  if (workspace === null || attachment === null) return usable(place)
  const { instance } = attachment
  const check = await targets.workspaces()?.check({ ...asked, workspace, instance })
  if (check === undefined || check.kind === 'unavailable') return UNAVAILABLE
  return check.kind === 'refused'
    ? unusable(`the workspace instance ${instance}`, check.reason)
    : usable({ ...place, workspaceAttachment: check.attachment, attached: [check.attached] })
}

/** The place with the marks for reading only its session, whose work this is, carries at this moment. */
export async function checkedPlace(
  ctx: Context,
  asking: Asking,
  place: SessionPlace,
  work: WorkSnapshot,
): Promise<CheckedPlace> {
  const targets = { workspaces: () => workspaceTargets(ctx), drbs: () => drbTargets(ctx) }
  const checked = await checkedPlaceWith(targets, asking, place).catch(() => UNAVAILABLE)
  if (checked.kind !== 'read' || checked.value.kind !== 'usable') return checked
  const carried = await marksCarriedBy(ctx, asking, work)
  if (carried === null) return UNAVAILABLE
  return usable({ ...checked.value.place, ...(carried.length === 0 ? {} : { carried }) })
}
