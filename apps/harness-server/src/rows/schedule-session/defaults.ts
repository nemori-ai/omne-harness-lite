import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { ScheduleSessionReach } from '@omne-harness/schedule'
import type { ScheduleSessionDefaults } from '@omne-harness/schedule-contract'
import {
  selectedResource,
  type Modes,
  type SessionAccess,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { definitionMappingsKey } from '../agent-adoptions/definition-mappings.ts'
import { sessionModesInstallationKey } from '../session-ad03/modes.ts'
import { marksCarriedBy } from '../session-ad03/working-directory.ts'
import { outOfCopies } from './out-of-copies.ts'
import { standingByName, standingIn } from '../session-provider/work-port.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'

type ForNew = NonNullable<ScheduleSessionDefaults['forNew']>

/** The modes of a session as a schedule saves them: the environment by the name and revision of its adoption. */
export function savedModesOf(modes: Modes): ForNew['modes'] {
  const { name, revision } = modes.environment
  return {
    permission: modes.permission,
    environmentAdoptionRef: `${name}@${revision}`,
    collaboration: modes.collaboration,
  }
}

/** The resource a session selects now as a schedule saves it: its workspace, none, or the DRB in place of a workspace. Undefined: the workspace id has no text. */
export function savedResourceOf(
  work: Pick<WorkSnapshot, 'creation' | 'changes'>,
): Pick<ForNew, 'workspace' | 'drbRef' | 'emptied'> | undefined {
  const selected = selectedResource(work)
  if (selected.kind === 'none')
    return selected.why === 'emptied' ? { workspace: null, emptied: true } : { workspace: null }
  if (selected.kind === 'drb') return { workspace: null, drbRef: selected.drb }
  const text = workspaceCodec.encode(selected.workspace)
  const { attachment } = selected
  if (!text.ok) return undefined
  return {
    workspace: {
      workspaceRef: text.value,
      instanceRef: attachment.instance,
      basisRef: attachment.basis,
    },
  }
}

type Work = Readonly<{ access: SessionAccess<unknown>; work: WorkSnapshot }>
/** The work of a session read as its maintainer: null when the tenant has no such session, undefined when it cannot be read now. */
async function readAsMaintainer(
  ctx: Context,
  tenant: TenantId,
  session: SessionId,
): Promise<Work | null | undefined> {
  const issued = await toolRuntimeHolder(ctx)
    .workPrincipals()
    ?.forSession({ actor: 'maintainer', tenant, session })
  const scope = ctx.intercept(sessionKey, { caller: 'maintainer' })
  const service = scope.get(sessionKey, false) as SessionService | undefined
  if (service === undefined || issued === undefined) return undefined
  if ('failure' in issued) return issued.failure.kind === 'denied' ? null : undefined
  const access = { principal: issued.ok, tenant, session }
  const read = await service.work.readWork({ ...access, opensAtRest: true })
  return 'ok' in read ? { access, work: read.ok } : undefined
}

export function reachOf(work: Pick<WorkSnapshot, 'creation' | 'changes'>): ScheduleSessionReach {
  const selected = selectedResource(work)
  const isOpen = selected.kind === 'none' && selected.why !== 'emptied'
  return isOpen && work.creation.sealed !== true ? 'every-file' : 'attached'
}

/** The files the work of a session reaches: what a schedule leaves to a session runs there. */
export async function sessionReachOf(
  ctx: Context,
  tenant: string,
  session: string,
): Promise<ScheduleSessionReach> {
  const at = await standingByName(standingIn(ctx))(tenant, session)
  if (at.kind === 'work') return reachOf(at.work)
  return at.kind === 'none' ? 'absent' : 'unknown'
}

const markOf = (carried: unknown): unknown => (carried as Readonly<{ mark?: unknown }> | null)?.mark

export function keptBeside(kept: readonly string[], now: readonly unknown[]): readonly string[] {
  const carried = now.map(markOf)
  const others = kept.filter(each => !carried.includes(markOf(JSON.parse(each))))
  return [...others, ...now.map(each => JSON.stringify(each))]
}

export async function sessionMarksOf(
  ctx: Context,
  tenant: string,
  session: string,
  kept: readonly string[],
): Promise<readonly string[] | 'unknown'> {
  const at = await standingByName(standingIn(ctx))(tenant, session)
  if (at.kind === 'none') return kept
  if (at.kind !== 'work') return 'unknown'
  const legal = tenantCodec.parse(tenant)
  const read = legal.ok ? await readAsMaintainer(ctx, legal.value, session as SessionId) : undefined
  if (read === undefined || read === null) return 'unknown'
  const carried = await marksCarriedBy(ctx, read.access, read.work)
  return carried === null ? 'unknown' : keptBeside(kept, carried)
}

/** What a new session takes from the session a tool call is in: its definition, its modes now and the resource it selects. Undefined: one of them cannot be read now. */
export async function sessionDefaultsOf(
  ctx: Context,
  tenant: TenantId,
  session: string | null,
): Promise<ForNew | undefined> {
  if (session === null) return undefined
  const installation = ctx.get(sessionModesInstallationKey)
  const read = await readAsMaintainer(ctx, tenant, session as SessionId)
  if (installation === undefined || read === undefined || read === null) return undefined
  const { access, work } = read
  const modes = await installation.readModes(access)
  if (modes.kind !== 'read') return undefined
  const selected = savedResourceOf(work)
  const resource =
    selected === undefined ? undefined : await outOfCopies(ctx, access, work, selected)
  if (resource === undefined) return undefined
  return {
    agentDefinitionRef: work.definition.name,
    modes: savedModesOf(modes.modes),
    ...resource,
  }
}

/** What a new session takes from a definition when a person leaves it out: that definition with its modes, and no workspace. Undefined: the tenant has no such definition, or it cannot be read. */
export async function definitionDefaultsOf(
  ctx: Context,
  tenantText: string,
  definition: string,
): Promise<ForNew | undefined> {
  const tenant = tenantCodec.parse(tenantText)
  const mappings = ctx.get(definitionMappingsKey)
  if (!tenant.ok || mappings === undefined) return undefined
  const found = await mappings.named({ tenant: tenant.value }, definition)
  if (found.kind !== 'found') return undefined
  return { agentDefinitionRef: definition, modes: savedModesOf(found.entry.modes), workspace: null }
}
