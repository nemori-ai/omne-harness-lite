import type { Context } from '@deepseek-ai/cordis'
import type { Adoption, AgentDefinition } from '@omne-harness/agent-contract'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import type { Relation, SessionId } from '@omne-harness/session-contract'
import { definitionMappingsKey } from './definition-mappings.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { inWorkspace } from '../tenant-assets/layers.ts'
import { lastTurnIn, madeFrom, readAsMaintainer, readOwnWork } from '../tenant-assets/turn.ts'

const KEPT = 8192
/** A session never comes from another one later than its creation; kept by the root of the tree, so a server forgets with it. */
const origins = new WeakMap<object, Map<string, SessionId | null>>()

export function noteMadeFrom(
  ctx: Context,
  session: SessionId,
  relation: Relation | undefined,
): SessionId | null {
  const known = origins.get(ctx.root) ?? new Map<string, SessionId | null>()
  origins.set(ctx.root, known)
  const from = madeFrom(relation)
  known.delete(session)
  known.set(session, from)
  if (known.size > KEPT) known.delete(known.keys().next().value!)
  return from
}

/** The session that sent out the one this access works for; null where a person started it or it works for none, undefined where that cannot be read. */
export async function madeFromOf(
  ctx: Context,
  access: Access<unknown>,
): Promise<SessionId | null | undefined> {
  const session = sessionWorkOf(access.principal, access.tenant)?.session as SessionId | undefined
  if (session === undefined) return null
  const known = origins.get(ctx.root)?.get(session)
  if (known !== undefined) return known
  const work = await readOwnWork(ctx, { ...access, session })
  return work === undefined ? undefined : noteMadeFrom(ctx, session, work.relation)
}

/** A session above another, with the definition it stands at now. */
export type Superior = Readonly<{
  session: SessionId
  adoption: Adoption
  definition: AgentDefinition
  /** A workspace brings the definition: no person opened anything on it. */
  carried: boolean
}>

const LEVELS = 16

/** Those above, from the one that sent it out to the one a person started; undefined when one cannot be read, never fewer. */
export async function superiorsFrom(
  ctx: Context,
  tenant: TenantId,
  from: SessionId | null,
): Promise<readonly Superior[] | undefined> {
  const found: Superior[] = []
  for (let session = from; session !== null;) {
    const read = found.length < LEVELS ? await readAsMaintainer(ctx, tenant, session) : undefined
    const mappings = ctx.get(definitionMappingsKey, false)
    if (read === undefined || mappings === undefined) return undefined
    const { adopted: adoption } = read.work.definition
    const carried = inWorkspace(adoption.revision)
    const turn = carried ? lastTurnIn(read) : null
    const side = await mappings.adopted(turn === null ? { tenant } : { tenant, turn }, adoption)
    if (side.kind !== 'found') return undefined
    const { definition, references } = side.side
    found.push({ session, adoption, definition: { ...definition, references }, carried })
    session = madeFrom(read.work.relation)
  }
  return found
}

export async function superiorsOf(
  ctx: Context,
  access: Access<unknown>,
): Promise<readonly Superior[] | undefined> {
  const from = await madeFromOf(ctx, access)
  return from === undefined ? undefined : superiorsFrom(ctx, access.tenant, from)
}
