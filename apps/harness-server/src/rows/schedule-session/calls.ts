import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { priorPeriodNote } from '@omne-harness/goal-contract'
import { goalsKey, type GoalsService } from '@omne-harness/goal-cordis-contract/cordis'
import { decodePosition, GOAL_SOURCES } from '@omne-harness/goal-session'
import type { JsonValue } from '@omne-harness/json-text'
import {
  accountCodec,
  tenantCodec,
  workspaceCodec,
  type TenantId,
} from '@omne-harness/legal-identity'
import {
  ScheduleIdSchema,
  type ScheduleCallContext,
  type ScheduleExecutionRow,
} from '@omne-harness/schedule-contract'
import { scheduleQueriesKey } from '@omne-harness/schedule-cordis-contract/cordis'
import type {
  Created,
  CreationOfJob,
  ExecutorCalls,
  SessionStanding,
} from '@omne-harness/schedule-session'
import {
  sourceRequestIdentities,
  type EntryId,
  type SessionCreation,
  type SessionFailure,
  type SessionId,
  type SessionOperationId,
  type SessionWorkPrincipals,
  type WorkPort,
  type WorkStanding,
} from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { contextInitialization } from '../../assembly/session-context-initialization.ts'
import { drbTargets } from '../drb-session/targets.ts'
import { workspaceTargets } from '../session-access/workspace-targets.ts'
import { goalHolder } from '../goal/holder.ts'
import { namedWorkOf, workPortOf } from '../session-provider/work-port.ts'
import {
  definitionMappingsKey,
  mappedDefinitionFor,
} from '../agent-adoptions/definition-mappings.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const UNKNOWN = { kind: 'unknown' } as const
const UNSETTLED = new Set<SessionFailure['kind']>(['commit-unknown', 'unavailable', 'quarantined'])

export type ScheduleSessionPorts = Readonly<{
  system: unknown
  workPrincipals(): SessionWorkPrincipals<unknown> | undefined
}>

type Work = Extract<WorkStanding, { kind: 'work' }>

export function standingOf({ line, stands, work }: Work): SessionStanding {
  const { name, adopted } = work.definition
  return {
    line,
    usable: stands !== 'archived' && work.frozen === null,
    quiet: stands !== 'running' && stands !== 'waiting',
    run: work.run.kind === 'active' ? work.run.run : null,
    adopted: { name, version: adopted.revision },
  }
}

/** The workspace a Job saved for its session, as Session takes it: null for none, undefined when the saved id names no workspace. */
export function placedIn(saved: CreationOfJob['workspace']) {
  if (saved === null) return null
  const workspace = workspaceCodec.parse(saved.workspaceRef)
  const attachment = { instance: saved.instanceRef, basis: saved.basisRef }
  return workspace.ok ? { workspace: workspace.value, attachment } : undefined
}

type DrbChoice =
  | Readonly<{ kind: 'selected'; place: Pick<SessionCreation, 'drb' | 'attached'> }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' }>

/** Whether a session of the tenant can select the DRB at this moment, by the check Session makes before it selects one. */
export async function drbChoiceOf(
  ctx: Context,
  system: unknown,
  tenant: TenantId,
  drb: string,
): Promise<DrbChoice> {
  const asked = { principal: system as Principal, tenant, drb }
  const check = await drbTargets(ctx)
    .check(asked)
    .catch(() => UNAVAILABLE)
  if (check.kind === 'selectable') {
    const { selected, attached } = check
    return { kind: 'selected', place: { drb: selected, attached } }
  }
  if (check.kind !== 'refused') return UNAVAILABLE
  const reason =
    check.reason === 'not-in-use' ? `the DRB ${drb} was released` : `no DRB ${drb} is found`
  return { kind: 'refused', reason }
}

type PlacedIn = NonNullable<ReturnType<typeof placedIn>>

async function namedAt(
  ctx: Context,
  system: unknown,
  tenant: TenantId,
  { workspace, attachment }: PlacedIn,
): Promise<Pick<SessionCreation, 'attached'>> {
  const { instance } = attachment
  const asked = { principal: system as Principal, tenant, workspace, instance }
  const check = await Promise.resolve(workspaceTargets(ctx)?.check(asked)).catch(() => undefined)
  return check?.kind === 'attachable' ? { attached: [check.attached] } : {}
}

const RUN_STARTED = ['run.started']
const RUN_PAGE_BYTES = 65_536
const FORWARD = { direction: 'forward', pageBytes: RUN_PAGE_BYTES } as const
export function firstRunIn(entries: readonly Readonly<{ kind: string; payload: JsonValue }>[]) {
  const payload = entries.find(entry => entry.kind === 'run.started')?.payload
  const members = payload?.kind === 'object' ? payload.entries : []
  const run = members.find(member => member.key === 'run')?.value
  return run?.kind === 'string' ? run.value : null
}

/** Whether a run is the Job's own: its first batch is the start reminder of the Job's goal and nothing else. */
export const ownRound = (initial: readonly string[], start: string): boolean =>
  initial.length === 1 && initial[0] === start

export const startInputOf = (tenant: TenantId, session: SessionId, request: string) =>
  sourceRequestIdentities({ tenant, source: GOAL_SOURCES.start, request, session }).input

export function refusedBy(failure: SessionFailure): Created {
  if (failure.kind === 'conflict') return { kind: 'created' }
  if (UNSETTLED.has(failure.kind)) return UNKNOWN
  const reason =
    failure.kind === 'invalid' ? `invalid: ${failure.field}: ${failure.reason}` : failure.kind
  return { kind: 'refused', recoverable: failure.kind === 'denied', reason }
}

export function relationOf(
  parent: string | null,
  session: string,
): Pick<SessionCreation, 'relation'> {
  if (parent === null) return {}
  const digest = createHash('sha256').update(session).digest('hex')
  const basis = {
    owner: '@omne-harness/schedule-session',
    record: `schedule-job-session/${session}`,
    revision: '1',
    digest: `sha256:${digest}`,
  }
  return { relation: { kind: 'child', parent: parent as SessionId, basis } }
}

/** The session that goes on with the work the Job returns to; undefined while it cannot be told. */
async function parentNow(
  lines: Pick<WorkPort, 'standing'>,
  tenant: TenantId,
  parent: string | null,
): Promise<string | null | undefined> {
  if (parent === null) return null
  const at = await lines.standing({ tenant, session: parent as SessionId })
  if (at.kind === 'none') return parent
  return at.kind === 'work' ? at.session : undefined
}

async function creationOf(
  ctx: Context,
  { system, lines }: Readonly<{ system: unknown; lines: Pick<WorkPort, 'standing'> }>,
  tenant: TenantId,
  input: Parameters<ExecutorCalls['sessions']['create']>[0],
): Promise<SessionCreation | Created> {
  const { creation } = input
  const mappings = ctx.get(definitionMappingsKey)
  if (mappings === undefined) return UNKNOWN
  const resolved = await mappedDefinitionFor(mappings, { tenant }, creation.agent)
  if (resolved === 'unavailable') return UNKNOWN
  if (resolved === undefined)
    return { kind: 'refused', recoverable: true, reason: `no Agent definition ${creation.agent}` }
  const { tenantDefaults, ...mapped } = resolved
  const fixed = mappings.modesFor(creation.agent)?.modes
  const { permission, collaboration } = creation.modes
  const placed = placedIn(creation.workspace)
  if (placed === undefined)
    return { kind: 'refused', recoverable: false, reason: 'invalid: workspace: not a workspace' }
  // The DRB is judged at this moment; one released or not found blocks the Job, never another resource.
  const chosen = creation.drb === null ? null : await drbChoiceOf(ctx, system, tenant, creation.drb)
  if (chosen?.kind === 'unavailable') return UNKNOWN
  if (chosen?.kind === 'refused')
    return { kind: 'refused', recoverable: true, reason: chosen.reason }
  const parent = await parentNow(lines, tenant, creation.parent)
  if (parent === undefined) return UNKNOWN
  const named = placed === null ? {} : await namedAt(ctx, system, tenant, placed)
  return {
    ...mapped,
    ...named,
    definition: { name: creation.agent, candidate: resolved.candidate },
    purpose: 'schedule',
    workspace: placed?.workspace ?? null,
    workspaceAttachment: placed?.attachment ?? null,
    ...(chosen === null ? {} : chosen.place),
    ...(creation.carried.length === 0
      ? {}
      : { carried: creation.carried.map(each => JSON.parse(each) as JsonValue) }),
    modes:
      fixed === undefined
        ? { kind: 'tenant-default', source: tenantDefaults }
        : { kind: 'explicit', value: { ...fixed, permission, collaboration } },
    initial: null,
    attendance: 'unattended',
    ...relationOf(parent, input.session),
  }
}

/** The calls a Job makes of Session and Goal as this release makes them. A tenant text that names no tenant reads as nothing there. */
export function executorCallsOf(ctx: Context, ports: ScheduleSessionPorts): ExecutorCalls {
  const faceOf = (caller: 'intake' | 'reader') => {
    const scope = ctx.intercept(sessionKey, { caller })
    return () => scope.get(sessionKey, false) as SessionService | undefined
  }
  const [intake, reader] = [faceOf('intake'), faceOf('reader')]
  const { system } = ports
  const lines = workPortOf(ctx, system)
  const legal = (text: string): TenantId | undefined => {
    const parsed = tenantCodec.parse(text)
    return parsed.ok ? parsed.value : undefined
  }
  const goals = () => ctx.get(goalsKey) as GoalsService | undefined
  return {
    sessions: {
      async definition({ tenant: text, agent }) {
        const tenant = legal(text)
        const mappings = ctx.get(definitionMappingsKey)
        if (tenant === undefined) return { kind: 'read', value: false }
        if (mappings === undefined) return UNAVAILABLE
        const resolved = await mappedDefinitionFor(mappings, { tenant }, agent)
        return resolved === 'unavailable'
          ? UNAVAILABLE
          : { kind: 'read', value: resolved !== undefined }
      },
      async selectable({ tenant: text, drb }) {
        const tenant = legal(text)
        if (tenant === undefined) return { kind: 'read', value: `no DRB ${drb} is found` }
        const chosen = await drbChoiceOf(ctx, system, tenant, drb)
        if (chosen.kind === 'unavailable') return UNAVAILABLE
        return { kind: 'read', value: chosen.kind === 'refused' ? chosen.reason : null }
      },
      async workspace({ workspace }) {
        return {
          kind: 'read',
          value: placedIn(workspace) === undefined ? 'invalid: workspace: not a workspace' : null,
        }
      },
      async create(input) {
        const tenant = legal(input.tenant)
        if (tenant === undefined)
          return { kind: 'refused', recoverable: false, reason: 'not-a-tenant' }
        const service = intake()
        const creation = await creationOf(ctx, { system, lines }, tenant, input)
        if ('kind' in creation) return creation
        if (service === undefined) return UNKNOWN
        const request = {
          principal: system,
          tenant,
          session: input.session as SessionId,
          operation: input.operation as SessionOperationId,
          creation,
        }
        const { initialization } = contextInitialization(request)
        const answer = await service.management.create({
          ...request,
          creation: { ...creation, initialization },
        })
        return 'ok' in answer ? { kind: 'created' } : refusedBy(answer.failure)
      },
      async standing({ tenant: text, session }) {
        const at = await namedWorkOf(lines).standing(text, session)
        if (at.kind === 'none') return { kind: 'read', value: null }
        return at.kind === 'work' ? { kind: 'read', value: standingOf(at) } : UNAVAILABLE
      },
      async stop({ tenant: text, session, request, urgency }) {
        const tenant = legal(text)
        if (tenant === undefined) return 'stopped'
        const asked = { tenant, session: session as SessionId, request }
        return lines.stop({ ...asked, urgency: urgency === 'forced' ? 'force' : 'graceful' })
      },
      async roundAfter({ tenant: text, moment }) {
        const tenant = legal(text)
        const place = decodePosition(moment)
        const service = reader()
        if (tenant === undefined || place === null || service === undefined) return UNAVAILABLE
        const { session, entry: after } = place
        const issued = await ports
          .workPrincipals()
          ?.forSession({ actor: 'maintainer', tenant, session })
        if (issued === undefined || !('ok' in issued)) return UNAVAILABLE
        const asked = { principal: issued.ok, tenant, session, kinds: RUN_STARTED, ...FORWARD }
        const page = await service.history.begin({ ...asked, from: after as EntryId | null })
        return 'ok' in page
          ? { kind: 'read', value: { session, after, run: firstRunIn(page.ok.entries) } }
          : UNAVAILABLE
      },
      async opened({ tenant: text, session, request }) {
        const tenant = legal(text)
        const at = await namedWorkOf(lines).standing(text, session)
        if (tenant === undefined || at.kind !== 'work') return UNAVAILABLE
        const { run } = at.work
        if (run.kind !== 'active') return { kind: 'read', value: null }
        return {
          kind: 'read',
          value: ownRound(run.initial, startInputOf(tenant, at.session, request)),
        }
      },
    },
    goals: {
      ...goalCallsOf(goals, system),
      rules: ({ tenant }) => jobRulesOf(ctx, tenant),
      priorContext: input => priorContextOf(ctx, goals, system, input),
    },
  }
}

function ownerCallContext(tenantRef: string, request: string): ScheduleCallContext | undefined {
  const tenant = tenantCodec.parse(tenantRef)
  const account = tenant.ok ? accountCodec.encode(tenant.value.account) : undefined
  if (!tenant.ok || account === undefined || !account.ok) return undefined
  const owner = { kind: 'tenant' as const, tenantId: tenantRef, ownerId: account.value }
  return {
    principalRef: 'schedule-session/prior',
    owner,
    actor: { kind: 'human', actorRef: owner.ownerId },
    authContextRef: 'schedule-session/prior',
    requestId: `schedule-session/prior/${request}`,
    originatingSessionRef: null,
  }
}

function latestConcludedPrior(
  rows: readonly ScheduleExecutionRow[],
  currentJobId: string,
): Readonly<{ jobId: string; sessionRef: string }> | null {
  for (const row of rows) {
    if (row.kind !== 'slot' || row.job === null || row.job.jobId === currentJobId) continue
    const { body } = row.job
    if (
      body.kind !== 'execution' ||
      body.executionState !== 'concluded' ||
      body.executionRef === null
    )
      continue
    return { jobId: row.job.jobId, sessionRef: body.executionRef }
  }
  return null
}

async function priorContextOf(
  ctx: Context,
  goals: () => GoalsService | undefined,
  system: unknown,
  input: Readonly<{ tenant: string; scheduleId: string; jobId: string }>,
): ReturnType<NonNullable<ExecutorCalls['goals']['priorContext']>> {
  const queries = ctx.get(scheduleQueriesKey, false)
  const parsedId = ScheduleIdSchema.safeParse(input.scheduleId)
  const callCtx = ownerCallContext(input.tenant, input.jobId)
  if (queries === undefined || !parsedId.success || callCtx === undefined) return UNAVAILABLE
  const page = await queries
    .executions(callCtx, {
      scheduleId: parsedId.data,
      from: null,
      to: null,
      cursor: null,
      limit: 20,
    })
    .catch(() => undefined)
  if (page?.kind !== 'ok') return UNAVAILABLE
  const prior = latestConcludedPrior(page.value.items, input.jobId)
  if (prior === null) return { kind: 'read', value: null }
  const read = await goals()?.read({ tenant: input.tenant, subject: system }, prior.sessionRef)
  if (read === undefined || read.kind !== 'done') return UNAVAILABLE
  const record = read.value
  if (record === null || record.history[0]?.operation !== `schedule-job:${prior.jobId}`)
    return { kind: 'read', value: null }
  return { kind: 'read', value: priorPeriodNote(record) }
}

async function jobRulesOf(
  ctx: Context,
  tenant: string,
): ReturnType<ExecutorCalls['goals']['rules']> {
  const set = await goalHolder(ctx).examination?.(tenant)
  if (set === undefined || set === null) return UNAVAILABLE
  return { kind: 'read', value: { maxExaminations: set.maxExaminations, job: set.job } }
}

function goalCallsOf(
  goals: () => GoalsService | undefined,
  system: unknown,
): Omit<ExecutorCalls['goals'], 'rules' | 'priorContext'> {
  return {
    read: async ({ tenant, session }) =>
      (await goals()?.read({ tenant, subject: system }, session)) ?? {
        kind: 'basis-unavailable',
      },
    set: async ({ tenant, session, operation, by, draft, priorContext }) =>
      (await goals()?.write(
        { tenant, subject: system },
        {
          session,
          operation,
          by,
          proposal: { kind: 'set', draft },
          words: null,
          draftedBy: 'creator',
          ...(priorContext === undefined ? {} : { priorContext }),
        },
      )) ?? { kind: 'basis-unavailable' },
    command: async ({ tenant, session, command }) =>
      (await goals()?.command(
        { tenant, subject: system },
        { session, command: { kind: command } },
      )) ?? { kind: 'basis-unavailable' },
  }
}
