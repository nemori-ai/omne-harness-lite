import type { Context } from '@deepseek-ai/cordis'
import { isOpen, tenantIdSchema, type SessionRef } from '@omne-harness/dispatch-contract'
import { dispatchingKey } from '@omne-harness/dispatch-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { WorkingDirectory } from '@omne-harness/session-adapters'
import type { SessionId, WorkPort, WorkSnapshot } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import type { CopyLines, LineNow } from '@omne-harness/workspace-access'
import {
  instanceId,
  lineOfWork,
  type InstanceId,
  type LineOfWork,
} from '@omne-harness/workspace-contract'
import { sessionActionStandingKey } from '../authorization/action-standing.ts'
import { sessionWorkingDirectoryKey } from '../session-ad03/working-directory.ts'
import { instancesOf } from '../session-others-changed/ports.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { lastReply } from './last-reply.ts'
import type { DispatchedAs } from './word-side.ts'

export function readingOf(ctx: Context) {
  const maintainer = ctx.intercept(sessionKey, { caller: 'maintainer' })
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  const faces = (scope: Context) => scope.get(sessionKey, false) as SessionService | undefined

  /** The session, as the principal that works in it. */
  async function asSession(tenant: TenantId, session: string): Promise<unknown> {
    const issued = await toolRuntimeHolder(ctx)
      .workPrincipals()
      ?.forSession({ actor: 'maintainer', tenant, session: session as SessionId })
    return issued !== undefined && 'ok' in issued ? issued.ok : null
  }
  async function workOf(tenant: TenantId, session: string): Promise<WorkSnapshot | null> {
    const principal = await asSession(tenant, session)
    if (principal === null) return null
    const named = { principal, tenant, session: session as SessionId, opensAtRest: true }
    const read = await faces(maintainer)?.work.readWork(named)
    return read !== undefined && 'ok' in read ? read.ok : null
  }
  async function directoryOf(tenant: TenantId, work: WorkSnapshot) {
    const principal = await asSession(tenant, work.session)
    if (principal === null) return null
    const directory = ctx.get(sessionWorkingDirectoryKey, false)
    const at = await directory?.inForce({ principal, tenant, snapshot: work })
    return at === undefined || 'unavailable' in at ? null : at
  }
  async function standingAs(tenant: TenantId, work: WorkSnapshot) {
    const acting = sessionWorkOf(await asSession(tenant, work.session), tenant)
    const standing = ctx.get(sessionActionStandingKey, false)
    if (acting === undefined || standing === undefined) return null
    // Of the session and not of the round it is in: one that only begins has nothing on record to be judged by.
    const who = { principal: acting.principal, tenant, execution: null }
    return (call: Parameters<typeof standing.of>[1]) => standing.of(who, call)
  }
  return {
    asSession,
    workOf,
    directoryOf,
    standingAs,
    replyOf: async (at: Readonly<{ tenant: TenantId; session: SessionId }>) => {
      const principal = await asSession(at.tenant, at.session)
      const service = faces(reader)
      if (principal === null || service === undefined) return ''
      return lastReply(asked => service.history.begin({ principal, ...at, ...asked }))
    },
  }
}
export type Reading = ReturnType<typeof readingOf>

export const idsOf = (at: WorkingDirectory): readonly InstanceId[] =>
  instancesOf(at).flatMap(({ instance }) => instanceId(instance) ?? [])

export const dispatchedIn =
  (ctx: Context, reading: Reading) =>
  async (tenant: TenantId, line: LineOfWork): Promise<DispatchedAs | null | 'unavailable'> => {
    const dispatching = ctx.get(dispatchingKey, false)
    const text = tenantCodec.encode(tenant)
    if (dispatching === undefined || !text.ok) return null
    const subject = await reading.asSession(tenant, line)
    if (subject === null) return 'unavailable'
    const session = line as string as SessionRef
    const asked = { tenant: tenantIdSchema.parse(text.value), subject, session, asking: null }
    const read = await dispatching.list(asked, { by: { sessions: [session] } })
    if (read.kind !== 'done') return 'unavailable'
    const latest = read.value.at(-1)
    if (latest === undefined) return null
    const { dispatcher, callId, changedAt } = latest
    const failure = latest.failure?.detail ?? null
    return { dispatcher, callId, failure, endedAtMs: isOpen(latest) ? null : Date.parse(changedAt) }
  }

/** The lines of work that a session dispatched, each once. */
export const dispatchedBy =
  (ctx: Context, reading: Reading) =>
  async (tenant: TenantId, session: string): Promise<readonly LineOfWork[] | 'unavailable'> => {
    const dispatching = ctx.get(dispatchingKey, false)
    const text = tenantCodec.encode(tenant)
    if (dispatching === undefined || !text.ok) return []
    const subject = await reading.asSession(tenant, session)
    if (subject === null) return 'unavailable'
    const dispatcher = session as SessionRef
    const asked = {
      tenant: tenantIdSchema.parse(text.value),
      subject,
      session: dispatcher,
      asking: null,
    }
    const read = await dispatching.list(asked, { by: { dispatcher } })
    if (read.kind !== 'done') return 'unavailable'
    const lines = read.value.flatMap(({ session: worker, mode }) =>
      worker === null || mode === 'handoff' ? [] : (lineOfWork(worker) ?? []),
    )
    return [...new Set(lines)]
  }

function roundOf({
  stands,
  work,
  failure,
}: Readonly<{ stands: string; work: WorkSnapshot; failure: string | null }>): LineNow['round'] {
  if (stands === 'running' || stands === 'waiting' || work.run.kind !== 'terminal')
    return { kind: 'running' }
  const { outcome } = work.run.terminal
  if (outcome === 'failed') return { kind: 'failed', reason: failure ?? '' }
  return { kind: outcome === 'cancelled' ? 'cancelled' : 'over' }
}

/** What whoever draws the copies asks of the sessions that work in them. */
export function copyLinesOf(ctx: Context, lines: Pick<WorkPort, 'standing'>): CopyLines {
  const reading = readingOf(ctx)
  const dispatched = dispatchedIn(ctx, reading)

  async function nowOf(tenant: TenantId, line: LineOfWork): Promise<LineNow | null> {
    const at = await lines.standing({ tenant, session: line as string as SessionId })
    if (at.kind !== 'work') return null
    const read = await dispatched(tenant, line)
    const by = read === 'unavailable' ? null : read
    return {
      session: at.work.session,
      dispatchedBy: by?.dispatcher ?? null,
      callId: by?.callId ?? null,
      isArchived: at.stands === 'archived',
      round: roundOf({ ...at, failure: by?.failure ?? null }),
    }
  }

  return {
    async now({ tenant }, all) {
      const found = await Promise.all(
        all.map(async line => [line, await nowOf(tenant, line).catch(() => null)] as const),
      )
      return new Map(found.flatMap(([line, now]) => (now === null ? [] : [[line, now]])))
    },
    async lineOf({ tenant }, session) {
      const work = await reading.workOf(tenant, session)
      return work === null || work.lifecycle === 'archived' ? null : lineOfWork(session)
    },
    async isIn({ tenant }, session, copy) {
      const work = await reading.workOf(tenant, session)
      const at = work === null ? null : await reading.directoryOf(tenant, work)
      return at === null ? 'unavailable' : idsOf(at).includes(copy)
    },
  }
}
