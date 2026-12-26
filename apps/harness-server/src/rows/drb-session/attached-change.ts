import type { Context } from '@deepseek-ai/cordis'
import {
  drbIdSchema,
  selectedDrb,
  type Actor,
  type DrbId,
  type DrbServices,
  type TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import {
  drbChangesKey,
  drbKey,
  type DrbChangesService,
} from '@omne-harness/drb-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { DrbTargets } from '@omne-harness/session-access'
import type { AttachedNow } from '@omne-harness/session-adapters/cordis'
import type { SessionId, WorkspaceChanger } from '@omne-harness/session-contract'
import type { ConsumerReads } from './consumers.ts'
import { drbTargets, drbTenantOf } from './targets.ts'

type Services = Pick<DrbServices, 'selection' | 'use'>
type Asked = Readonly<{
  principal: unknown
  tenant: TenantId
  session: SessionId
  drb: string
}>

const consumerOf = (by: Actor): string | undefined =>
  by.kind === 'agent' ? by.consumer : undefined

/** What a session that stays in a DRB has attached now, and who last changed it. Null: nobody changed the DRB since it was made, or it can no longer be used. */
export async function attachedNow(
  targets: DrbTargets,
  services: Pick<Services, 'selection'> | undefined,
  { session, ...asked }: Asked,
): Promise<AttachedNow> {
  const tenant = drbTenantOf(asked.tenant)
  const id = drbIdSchema.safeParse(asked.drb)
  if (services === undefined || tenant === null || !id.success)
    return { kind: 'unavailable', diagnostic: 'the DRB provider is not installed' }
  const { principal } = asked
  const last = await services.selection.changed({ tenant, principal }, id.data)
  if (last.kind !== 'done')
    return { kind: 'unavailable', diagnostic: 'who changed the DRB cannot be told now' }
  if (last.value === null) return { kind: 'read', change: null }
  const check = await targets.check({ ...asked, principal: principal as Principal })
  if (check.kind === 'refused') return { kind: 'read', change: null }
  if (check.kind !== 'selectable')
    return { kind: 'unavailable', diagnostic: 'what the DRB has attached cannot be told now' }
  const { by: actor, through = consumerOf(actor) } = last.value
  const by: WorkspaceChanger = {
    who: actor.kind === 'agent' ? 'agent' : 'person',
    session: through === undefined || through === session ? 'this' : 'another',
  }
  const { selected, attached, basis } = check
  const change = {
    kind: 'workspace',
    value: null,
    workspaceAttachment: null,
    drb: selected,
    attached,
    by,
    basis,
    seen: { kind: 'drb', drb: asked.drb },
  } as const
  return { kind: 'read', change }
}

export const attachedNowOf = (ctx: Context, asked: Asked): Promise<AttachedNow> =>
  attachedNow(drbTargets(ctx), ctx.get(drbKey) as DrbServices | undefined, asked)

/** Writes a change of a DRB into the history of each session that works in it. What is missed here is written before the next step of the session. */
export function createAttachedNotes(
  reads: Pick<ConsumerReads, 'session' | 'targets' | 'system'>,
  services: () => Services | undefined,
): (tenant: DrbTenantId, drb: DrbId) => Promise<void> {
  async function noteIn(tenant: TenantId, session: SessionId): Promise<void> {
    const stood = await reads.session.stands(tenant, session)
    if (stood.kind !== 'read' || stood.value.kind !== 'there' || stood.value.archived) return
    const drb = selectedDrb(stood.value.selected)
    const self = drb === null ? null : await reads.session.self(tenant, session)
    if (drb === null || self === null || 'kind' in self) return
    const access = { principal: self.principal, tenant, session }
    const now = await attachedNow(reads.targets, services(), { ...access, drb })
    if (now.kind === 'read' && now.change !== null)
      await reads.session.note({ ...access, wanted: now.change })
  }
  return async (tenant, drb) => {
    const legal = tenantCodec.parse(tenant)
    if (!legal.ok) return
    const users = await services()?.use.usersOf({ tenant, principal: reads.system }, drb)
    if (users?.kind !== 'done') return
    for (const session of users.value)
      await noteIn(legal.value, session as SessionId).catch(() => undefined)
  }
}

export function followAttached(ctx: Context, reads: ConsumerReads): void {
  const note = createAttachedNotes(reads, () => ctx.get(drbKey) as DrbServices | undefined)
  ctx.inject([drbChangesKey], child => {
    const changes = child.get(drbChangesKey) as DrbChangesService
    child.effect(
      () =>
        changes.subscribe((tenant, _write, drb) => {
          if (drb !== undefined) void note(tenant, drb).catch(() => undefined)
        }),
      'drb-session.attached-notes',
    )
  })
}
