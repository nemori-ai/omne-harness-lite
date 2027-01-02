import type { Context } from '@deepseek-ai/cordis'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import {
  selectedResource,
  type SessionCreation,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'

export type Turn = Readonly<{ access: Access<unknown>; key: string; drb?: string }>

type Stood = Pick<WorkSnapshot, 'creation' | 'changes' | 'run'>

/** Whether a session has had a selected resource: a turn of it may have adopted one. */
export function hasSelected(snapshot: Pick<WorkSnapshot, 'creation' | 'changes'>): boolean {
  const { creation } = snapshot
  if (creation.workspace !== null || creation.drb !== undefined) return true
  return (snapshot.changes ?? []).some(
    change => change.kind === 'workspace' && (change.value !== null || change.drb !== undefined),
  )
}

export function drbMark(snapshot: Pick<WorkSnapshot, 'creation' | 'changes'>) {
  const selected = selectedResource(snapshot)
  return selected.kind === 'drb' ? { drb: selected.drb } : {}
}

/** The key of the turn a session is in, once it has had a selected resource; with `last`, of the last turn it had. */
export function turnKeyOf(snapshot: Stood, last = false): string | null {
  if (!hasSelected(snapshot)) return null
  const { run } = snapshot
  if (run.kind === 'active') return run.run
  return last && run.kind === 'terminal' ? run.terminal.run : null
}

const readers = new WeakMap<object, Context>()
const maintainers = new WeakMap<object, Context>()

export async function readOwnWork(
  ctx: Context,
  access: Access<unknown> & Readonly<{ session: SessionId }>,
): Promise<WorkSnapshot | undefined> {
  const scope = readers.get(ctx.root) ?? ctx.intercept(sessionKey, { caller: 'coordinator' })
  readers.set(ctx.root, scope)
  try {
    const read = await scope.get(sessionKey, false)?.work.readWork(access)
    return read === undefined || 'failure' in read ? undefined : read.ok
  } catch {
    return undefined
  }
}

/** The turn of the session a principal works for; null when it has none, undefined when the session cannot be read. */
export async function turnOfSession(
  ctx: Context,
  access: Access<unknown> & Readonly<{ session: SessionId }>,
): Promise<Turn | null | undefined> {
  const work = await readOwnWork(ctx, access)
  if (work === undefined) return undefined
  const key = turnKeyOf(work)
  const { principal, tenant } = access
  return key === null ? null : { access: { principal, tenant }, key, ...drbMark(work) }
}

/** The turn an access works in; null when it works for no session or has no turn, undefined when its session cannot be read. */
export async function turnOfAccess(
  ctx: Context,
  access: Access<unknown>,
): Promise<Turn | null | undefined> {
  const work = sessionWorkOf(access.principal, access.tenant)
  if (work === undefined) return null
  return turnOfSession(ctx, { ...access, session: work.session as SessionId })
}

export type ReadSession = Readonly<{ access: Access<unknown>; work: WorkSnapshot }>

/** Reads another session as its maintainer; undefined when it cannot be read. */
export async function readAsMaintainer(
  ctx: Context,
  tenant: TenantId,
  session: SessionId,
): Promise<ReadSession | undefined> {
  try {
    const issued = await toolRuntimeHolder(ctx)
      .workPrincipals()
      ?.forSession({ actor: 'maintainer', tenant, session })
    if (issued === undefined || !('ok' in issued)) return undefined
    const scope = maintainers.get(ctx.root) ?? ctx.intercept(sessionKey, { caller: 'maintainer' })
    maintainers.set(ctx.root, scope)
    const access = { principal: issued.ok as unknown, tenant }
    const read = await scope.get(sessionKey, false)?.work.readWork({ ...access, session })
    return read === undefined || 'failure' in read ? undefined : { access, work: read.ok }
  } catch {
    return undefined
  }
}

/** The turn a session read so is in, or the last one it had: what a dispatch of that turn reads the workspace by. */
export function lastTurnIn({ access, work }: ReadSession): Turn | null {
  const key = turnKeyOf(work, true)
  return key === null ? null : { access, key, ...drbMark(work) }
}

export async function lastTurnOf(
  ctx: Context,
  tenant: TenantId,
  session: SessionId,
): Promise<Turn | null | undefined> {
  const read = await readAsMaintainer(ctx, tenant, session)
  return read === undefined ? undefined : lastTurnIn(read)
}

export function madeFrom(relation: SessionCreation['relation']): SessionId | null {
  if (relation === undefined || relation === null) return null
  return 'parent' in relation ? relation.parent : 'origin' in relation ? relation.origin : null
}
