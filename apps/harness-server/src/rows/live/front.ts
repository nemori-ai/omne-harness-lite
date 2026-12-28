import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { loopLackText } from '@omne-harness/agent-contract'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import {
  callOf,
  LINE_KINDS,
  NO_LIVE_MODEL,
  type CalledSession,
  type CallEnds,
  type createFrontOver,
  type FrontPorts,
  type LinePorts,
} from '@omne-harness/live-adapters'
import {
  placeOf,
  type EntryId,
  type SessionAccess,
  type SessionCreation,
  type SessionFailure,
  type SessionId,
  type SessionOperationId,
} from '@omne-harness/session-contract'
import {
  sessionAccessCheckKey,
  sessionKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { writeJsonText } from '@omne-harness/json-text'
import { contextInitialization } from '../../assembly/session-context-initialization.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { contentDigest, definitionMappingsKey } from '../agent-adoptions/definition-mappings.ts'
import { accessIdentityOfCall } from '../server-entry/identity.ts'
import { callLoopCheck } from '../session-access/loops.ts'
import { checkedPlace } from '../session-access/place.ts'
import { principalFacts } from '../session-access/principal-facts.ts'
import { sessionModesInstallationKey } from '../session-ad03/modes.ts'
import { lastTurnIn, readAsMaintainer, type ReadSession } from '../tenant-assets/turn.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'

const OWNER = 'harness-server/live'
const UNAVAILABLE = { kind: 'unavailable' } as const
const LINE_PAGE_BYTES = 262_144
const NOWHERE = Object.freeze({ workspace: null, workspaceAttachment: null })
/** How the check of a loop says no live model can be chosen now: the same text it writes, so the two cannot drift. */
const NO_LIVE_MODEL_TEXT = loopLackText({ what: 'model-kind', kind: 'live' })
const NOT_READ = new Set<SessionFailure['kind']>(['unavailable', 'quarantined', 'commit-unknown'])

type At = Readonly<{ tenant: TenantId; session: SessionId }>

export function legCallerOf(ctx: Context): FrontPorts<Principal>['caller'] {
  const identity = accessIdentityOfCall(ctx)
  return async (tenant, login) => {
    const issued = identity.resume(tenant, login)
    if (issued.outcome !== 'issued') return issued.outcome === 'denied' ? 'denied' : 'unavailable'
    const fact = principalFacts.describe(issued.principal)
    return fact === undefined ? 'unavailable' : { principal: issued.principal, ...fact }
  }
}

/** Whether this member may send the session a message: the judgment an input of theirs takes, on one with no words. */
async function maySend(ctx: Context, access: SessionAccess<unknown>) {
  const { principal, tenant, session } = access
  const origin = { owner: OWNER, record: 'may-send', revision: '1', digest: 'none' }
  const message = { id: 'msg_none', role: 'user', blocks: [] }
  const value = { kind: 'ordinary', input: 'none', message, origin, source: 'session.user' }
  const input = { principal, tenant, session, operation: 'none', value }
  const command = { kind: 'accept', input } as never
  const decided = await ctx.get(sessionAccessCheckKey, false)?.check({
    access: { principal, tenant },
    operation: 'accept',
    target: { kind: 'session', session, command },
  })
  return decided?.kind ?? 'unavailable'
}

export function calledSessionOf(ctx: Context): FrontPorts<Principal>['called'] {
  const readWork = sessionWorkReaderOf(ctx)
  return async (access): Promise<CalledSession> => {
    const read = await readWork(access)
    if (read === undefined) return UNAVAILABLE
    if ('failure' in read) {
      const { kind } = read.failure
      return NOT_READ.has(kind) ? UNAVAILABLE : { kind: 'refused', reason: kind }
    }
    const { creation, definition, frozen, lifecycle } = read.ok
    if (lifecycle === 'archived') return { kind: 'refused', reason: 'archived' }
    if (frozen !== null) return { kind: 'refused', reason: 'frozen' }
    const may = await maySend(ctx, access)
    if (may !== 'allowed') return may === 'denied' ? { kind: 'refused', reason: may } : UNAVAILABLE
    const attended = creation.attendance !== 'unattended'
    return { kind: 'open', attended, definition: definition.adopted }
  }
}

/** The definition, the place and the modes the session has now. A place it could not be made at again is left out: a front uses none. */
async function likeItsSession(
  ctx: Context,
  tenant: TenantId,
  parent: ReadSession,
): Promise<
  Omit<SessionCreation, 'purpose' | 'initial'> | Readonly<{ refused: string }> | 'unavailable'
> {
  const { access, work } = parent
  const mappings = ctx.get(definitionMappingsKey)
  const installation = ctx.get(sessionModesInstallationKey)
  if (mappings === undefined || installation === undefined) return 'unavailable'
  const turn = lastTurnIn(parent)
  const asker = turn === null ? { tenant } : { tenant, turn }
  const [found, modes, place] = await Promise.all([
    mappings.adopted(asker, work.definition.adopted),
    installation.readModes({ ...access, session: work.session }),
    checkedPlace(ctx, access, placeOf(work), work),
  ])
  if (found.kind === 'absent') return { refused: 'unknown-name' }
  if (found.kind === 'unavailable' || modes.kind !== 'read' || place.kind !== 'read')
    return 'unavailable'
  const { candidate, execution, entryContract, initialModelSelection } = found.entry
  return {
    definition: { name: work.definition.name, candidate },
    execution,
    entryContract,
    ...(initialModelSelection === undefined ? {} : { initialModelSelection }),
    ...(place.value.kind === 'usable' ? place.value.place : NOWHERE),
    modes: { kind: 'explicit', value: modes.modes },
  }
}

export function frontPortsOf(
  ctx: Context,
  input: Readonly<{ system: unknown; begins: FrontPorts<Principal>['begins'] }>,
): FrontPorts<Principal> {
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const check = callLoopCheck(ctx)
  const { read } = lineReaderOf(ctx)
  return {
    caller: legCallerOf(ctx),
    called: calledSessionOf(ctx),
    begins: input.begins,
    async loop(asked) {
      const fit = await check(asked)
      if (fit.kind !== 'refused') return fit
      const lacks = (fit.detail ?? '').split('; ')
      const model = fit.reason === 'unfit' && lacks.includes(NO_LIVE_MODEL_TEXT)
      return { kind: 'refused', reason: model ? NO_LIVE_MODEL : fit.reason }
    },
    async head(at) {
      const page = await read(at, null, 'backward')
      return page === 'unavailable'
        ? page
        : { entry: (page.entries[0]?.id ?? null) as EntryId | null }
    },
    async create({ tenant, session, operation, parent, creation }) {
      const service = intake.get(sessionKey, false) as SessionService | undefined
      const from = await readAsMaintainer(ctx, tenant, parent)
      if (service === undefined || from === undefined) return 'unavailable'
      const like = await likeItsSession(ctx, tenant, from)
      if (like === 'unavailable') return like
      if ('refused' in like)
        return { failure: { kind: 'invalid', field: 'definition', reason: like.refused } }
      const made: SessionCreation = { ...like, ...creation }
      const request = { principal: input.system, tenant, session, operation, creation: made }
      const { initialization } = contextInitialization(request)
      return service.management.create({ ...request, creation: { ...made, initialization } })
    },
  }
}

function lineReaderOf(ctx: Context) {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  return {
    async read(
      { tenant, session }: At,
      after: string | null,
      direction: 'forward' | 'backward',
    ): ReturnType<LinePorts['read']> {
      const service = reader.get(sessionKey, false) as SessionService | undefined
      const as = await readAsMaintainer(ctx, tenant, session)
      if (service === undefined || as === undefined) return 'unavailable'
      const asked = {
        ...as.access,
        session,
        kinds: LINE_KINDS,
        pageBytes: LINE_PAGE_BYTES,
      }
      const page =
        after === null
          ? await service.history.begin({ ...asked, from: null, direction })
          : await service.history.since({ ...asked, after: after as EntryId })
      if (!('ok' in page)) return 'unavailable'
      const { entries, exhausted } = page.ok
      return {
        entries: entries.map(({ id, kind, payload }) => ({
          id,
          kind,
          payload: JSON.parse(writeJsonText(payload)) as unknown,
        })),
        more: !exhausted,
      }
    },
  }
}

export function linePortsOf(ctx: Context): Pick<LinePorts, 'read'> {
  const { read } = lineReaderOf(ctx)
  return { read: ({ after, ...at }) => read(at, after, 'forward') }
}

/** The two ends of the call an execution is the front of, from the session its principal works for. */
export function callEndsOf(ctx: Context) {
  const known = new WeakMap<object, CallEnds>()
  return async ({
    principal,
    tenant,
  }: Readonly<{ principal: unknown; tenant: TenantId }>): Promise<
    CallEnds | null | 'unavailable'
  > => {
    const at = sessionWorkOf(principal, tenant)
    if (at === undefined) return null
    const kept = known.get(at.principal)
    if (kept !== undefined && tenantEquals(kept.tenant, tenant)) return kept
    const front = at.session as SessionId
    const read = await readAsMaintainer(ctx, tenant, front)
    if (read === undefined) return 'unavailable'
    const call = callOf(read.work.creation)
    if (call === null) return null
    const ends = { tenant, front, line: call.line }
    known.set(at.principal, ends)
    return ends
  }
}

const ARCHIVE_AGAIN_MS = 2_000
const ARCHIVE_TRIES = 30

/** A front whose round is over is told of and archived by the process that wrote the end of it: its call is done. */
export function archiveFronts(ctx: Context, over: ReturnType<typeof createFrontOver>): void {
  const { read: readEntries } = lineReaderOf(ctx)
  const said = async (at: At) => {
    const page = await readEntries(at, null, 'backward')
    return page === 'unavailable' ? [] : page.entries
  }
  const maintainer = ctx.intercept(sessionKey, { caller: 'maintainer' })
  const timers = new Set<NodeJS.Timeout>()
  async function archive(at: At, tries: number): Promise<void> {
    const read = await readAsMaintainer(ctx, at.tenant, at.session)
    if (read !== undefined) {
      const { creation, lifecycle, run } = read.work
      if (callOf(creation) === null || lifecycle === 'archived') return
      if (run.kind === 'active') return
      await over(at.tenant, creation, () => said(at))
      const last = run.kind === 'terminal' ? run.terminal.run : 'none'
      const operation = `sop_${contentDigest(['live-front-over', at.session, last]).replace('sha256:', '')}`
      const service = maintainer.get(sessionKey, false) as SessionService | undefined
      const answer = await service?.work
        .control({
          ...read.access,
          session: at.session,
          operation: operation as SessionOperationId,
          intent: { kind: 'archive' },
        })
        .catch(() => undefined)
      if (answer !== undefined && 'ok' in answer) return
    }
    if (tries <= 1) {
      ctx.logger('live').warn(`the front ${at.session} of a call that is over was not archived`)
      return
    }
    const timer = setTimeout(() => {
      timers.delete(timer)
      void archive(at, tries - 1)
    }, ARCHIVE_AGAIN_MS)
    timers.add(timer.unref())
  }
  ctx.on('session-cordis-contract/committed', (tenant, session, _revision, _source, kinds) => {
    if (kinds.includes('run.terminal')) void archive({ tenant, session }, ARCHIVE_TRIES)
  })
  ctx.effect(() => () => timers.forEach(timer => clearTimeout(timer)), 'live.archive-fronts')
}
