import type { Context } from '@deepseek-ai/cordis'
import { segmentsBelow } from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import { access, tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import { untilHandedIn } from '@omne-harness/session-adapters'
import type { SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import {
  sessionContextBlocksKey,
  sessionInputSourcesKey,
  sessionKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { sleep } from '@omne-harness/time-source'
import {
  instanceId,
  LOCAL_SETTINGS,
  readCopySettings,
  SHARED_SETTINGS,
} from '@omne-harness/workspace-contract'
import {
  workspaceContentsKey,
  workspaceCopiesKey,
  workspaceInstancesKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { runTimeOf } from '../../entry/time.ts'
import { WORKSPACE_PRINCIPAL_KEY } from '../../entry/workspace-principal.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import { sessionActionStandingKey } from '../authorization/action-standing.ts'
import { WORKSPACE_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { dispatchHolder } from '../dispatch/holder.ts'
import { sessionWorkingDirectoryKey } from '../session-ad03/working-directory.ts'
import { instancesOf } from '../session-others-changed/ports.ts'
import { workPortOf } from '../session-provider/work-port.ts'
import { SYSTEM_EXTENSIONS_KEY, type SystemExtensionsRegistry } from '../system-extensions/index.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { copiesHolder } from '../workspace/copies.ts'
import { WORKSPACE_COPY_BLOCK, workspaceCopyBlock } from './block.ts'
import {
  createCopyPermissions,
  createIsolatedCopies,
  type ForeseeingPorts,
} from './dispatch-side.ts'
import { createLandingJob, type LandingJob } from './job.ts'
import { lastReply } from './last-reply.ts'
import { SessionCopies } from './service.ts'
import { createSessionSide, landingInputSource } from './session-side.ts'
import { tellLandingEnded } from './telemetry.ts'
import { attemptIsOver, copyUsesOf, landingPermits, type PermitPorts } from './uses.ts'

export const LANDING_JOB = 'workspace-landing'
const RETRY_MS = 1_000
const RETRY_CAP_MS = 30_000
const SETTINGS_MOST_BYTES = 256 * 1024
const INSTANCE = { owner: 'harness-server', ref: 'workspace-copies' }

function readingOf(ctx: Context) {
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
type Reading = ReturnType<typeof readingOf>

const WRITE = { tool: 'Files', command: 'write', params: { path: '.', text: '', mode: 'create' } }

const permitPorts = (ctx: Context, reading: Reading, lines: PermitPorts['lines']): PermitPorts => ({
  lines,
  async writingAs(tenant, { work }) {
    const [standing, at] = await Promise.all([
      reading.standingAs(tenant, work),
      reading.directoryOf(tenant, work),
    ])
    if (standing === null || at === null) return null
    const { stands } = await standing(WRITE)
    // The source of a copy is kept from it as well: that one is brought in here, and nowhere else.
    const onlyRead = (at.readonlyMarks ?? [])
      .filter(({ freed }) => freed !== true)
      .flatMap(({ roots = [], lets = [], allows = [] }) =>
        roots
          .filter(({ instead }) => instead === undefined)
          .map(({ root }) => ({ root, but: [...lets, ...allows] })),
      )
    return { stands, onlyRead }
  },
  async rootOf(tenant, { work }, source) {
    const principal = await reading.asSession(tenant, work.session)
    if (principal === null) return null
    const there = await ctx
      .get(workspaceInstancesKey, false)
      ?.verify(access(principal, tenant), source)
    return there?.kind === 'attachable' ? there.directory : null
  },
  isBelow: (root, path) => segmentsBelow(root, path, hostPathStyle()) !== undefined,
})

function foreseeingPorts(ctx: Context, reading: Reading): ForeseeingPorts {
  const asked = async (tenant: string, session: string) => {
    const legal = tenantCodec.parse(tenant)
    return legal.ok ? { tenant: legal.value, session } : null
  }
  return {
    async standing({ tenant, session }) {
      const at = await asked(tenant, session)
      const work = at === null ? null : await reading.workOf(at.tenant, at.session)
      return at === null || work === null ? null : reading.standingAs(at.tenant, work)
    },
    async prepareOf({ tenant, session }, root) {
      const at = await asked(tenant, session)
      const contents = ctx.get(workspaceContentsKey, false)
      const workspace = workspaceCodec.parse(root.workspace)
      const instance = instanceId(root.instance)
      if (at === null || contents === undefined || !workspace.ok || instance === null)
        return 'unavailable'
      const principal = await reading.asSession(at.tenant, at.session)
      if (principal === null) return 'unavailable'
      const textAt = async (path: string) => {
        const file = { workspace: workspace.value, instance, path }
        const range = { from: 0, bytes: SETTINGS_MOST_BYTES }
        const read = await contents.read(access(principal, at.tenant), file, range)
        if (read.kind === 'read') return new TextDecoder().decode(read.value.part)
        return read.kind === 'absent' ? null : 'unavailable'
      }
      const [shared, local] = [await textAt(SHARED_SETTINGS), await textAt(LOCAL_SETTINGS)]
      if (shared === 'unavailable' || local === 'unavailable') return 'unavailable'
      // What cannot be read is refused with its reason when the copy is asked for.
      const settings = readCopySettings({ shared, local })
      return settings.kind === 'read' ? settings.settings.prepare : null
    },
  }
}

/** Copies of a workspace beside the sessions that work in them: what they changed lands before their round ends, one process of the machine does it, and dispatched work is given copies of its own. */
export const workspaceCopiesRow = defineRow({
  row: 'workspace-copies',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: ['sessionCopies'],
    injects: [workspaceCopiesKey, SYSTEM_EXTENSIONS_KEY, WORKSPACE_PRINCIPAL_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx) {
    installRowGrant(ctx, WORKSPACE_COMPONENT)
    const logger = ctx.logger('workspace-copies')
    const warn = (line: string) => logger.warn(line)
    const copies = () => ctx.get(workspaceCopiesKey, false) ?? undefined
    const system: unknown = ctx.get(WORKSPACE_PRINCIPAL_KEY)
    const lines = workPortOf(ctx, system)
    const reading = readingOf(ctx)

    const time = runTimeOf(ctx)
    const side = createSessionSide({
      copies,
      lines,
      replyOf: reading.replyOf,
      handedIn({ tenant, session }, input, signal) {
        const readWork = async () => {
          const work = await reading.workOf(tenant, session)
          return work === null ? { failure: 'unavailable' } : { ok: work }
        }
        const pause = async (ms: number, until: AbortSignal) => void (await sleep(time, ms, until))
        return untilHandedIn({ readWork, pause }, input, signal)
      },
      warn,
    })
    new SessionCopies(ctx, side.beforeStep)
    ;(ctx.get(SYSTEM_EXTENSIONS_KEY) as SystemExtensionsRegistry).contribute(side.extension)
    ctx.inject([sessionInputSourcesKey], child => {
      child[sessionInputSourcesKey].register(landingInputSource(WORKSPACE_COMPONENT))
    })
    ctx.inject([sessionContextBlocksKey], child => {
      const block = workspaceCopyBlock({
        copies,
        async attached({ tenant, session }) {
          const work = await reading.workOf(tenant, session)
          const at = work === null ? null : await reading.directoryOf(tenant, work)
          return at === null ? null : instancesOf(at).map(({ instance }) => instance)
        },
      })
      child[sessionContextBlocksKey].register(WORKSPACE_COPY_BLOCK, block)
    })

    const held = copiesHolder(ctx)
    held.uses = copyUsesOf(lines)
    held.permits = landingPermits(permitPorts(ctx, reading, lines))
    ctx.inject([localityKey, workspaceCopiesKey], child => {
      const { upkeep } = child[workspaceCopiesKey]
      let job: LandingJob | null = null
      const start = () =>
        createLandingJob(runTimeOf(ctx), {
          upkeep,
          isOver: attemptIsOver(lines),
          async leave({ tenant, line }) {
            const legal = tenantCodec.parse(tenant)
            if (legal.ok) await copies()?.callAway(access(system, legal.value), line, null)
          },
          async ended(copy, end) {
            const landing = end.kind === 'landed' || end.kind === 'stopped' ? end.landing : null
            const figures = await upkeep.figuresOf(copy, landing).catch(() => null)
            if (figures !== null)
              tellLandingEnded(ctx.get(telemetryKey, false), INSTANCE, end, figures)
          },
          warn,
          retryMs: RETRY_MS,
          retryCapMs: RETRY_CAP_MS,
        })
      const stop = () => {
        job?.stop()
        job = null
      }
      child.effect(() => {
        const locality = child.get(localityKey) as Locality
        const own = locality.systemJob(
          LANDING_JOB,
          () => {
            if (job === null) job = start()
            else job.look()
          },
          stop,
        )
        const asked = (source: Parameters<LandingJob['asked']>[0]) => job?.asked(source)
        held.landingAsked = asked
        return () => {
          if (held.landingAsked === asked) held.landingAsked = null
          own.withdraw()
          stop()
        }
      }, 'workspace-copies.landing-job')
    })

    const dispatch = dispatchHolder(ctx)
    const isolated = createIsolatedCopies({
      copies,
      instances: () => ctx.get(workspaceInstancesKey, false) ?? undefined,
      asSession: reading.asSession,
    })
    const permissions = createCopyPermissions(foreseeingPorts(ctx, reading))
    dispatch.isolatedCopies = isolated
    dispatch.copyPermissions = permissions
    return {
      async stop() {
        if (dispatch.isolatedCopies === isolated) dispatch.isolatedCopies = null
        if (dispatch.copyPermissions === permissions) dispatch.copyPermissions = null
        held.uses = null
        held.permits = null
        return { kind: 'settled' as const }
      },
    }
  },
})
