import { isAbsolute } from 'node:path'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import {
  definitionMappingsKey,
  startableDefinitionFor,
} from '../agent-adoptions/definition-mappings.ts'
import {
  openRequestJournal,
  type DefinitionResolver,
  type ListFilters,
  type RequestJournal,
  type SessionListChanges,
  type SessionListEntry,
  type SessionListing,
  type TargetTenantPrincipals,
} from '@omne-harness/session-access'
import {
  createSessionAccessPlugin,
  type SessionCreateInput,
} from '@omne-harness/session-access/cordis'
import {
  DEFAULT_SESSION_INTAKE_LIMITS,
  type SessionDirectory,
  type SessionFailure,
  type SessionId,
  type SessionListFilter,
  type SessionListItem,
  type SessionListPage,
} from '@omne-harness/session-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { encodeInstant, parseInstant, type Instant } from '@omne-harness/utc-instant'
import { z } from 'zod'
import {
  contextInitialization,
  type ContextCreation,
} from '../../assembly/session-context-initialization.ts'
import { sessionListChangesKey } from '../session-list-changes.ts'
import { LOCAL_CLIENT_HISTORY_KINDS } from '../../local/operator-defaults.ts'
import {
  OUTBOUND_GATE_KEY,
  mayLeave,
  outboundGateOf,
  type BeforeOutbound,
} from '../../outbound-gate.ts'
import { defineRow } from '../../row.ts'
import { principalFacts } from './principal-facts.ts'
import { sessionCommandsPlugin } from './commands.ts'
import { accessIdentityOfCall, memberActingOfCall } from '../server-entry/identity.ts'
import { runFailureCauses } from './causes.ts'
import { modelTargets } from './model-targets.ts'
import { workspaceTargets } from './workspace-targets.ts'
import { drbTargets } from '../drb-session/targets.ts'
import { resourceSelections } from './resource-selections.ts'
import { keptValues } from './kept-values.ts'
import { loopSelections, loopTargets } from './loops.ts'
import { openedWork } from './opened-work.ts'
import { sessionDenials } from './session-denials.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { independentValuesOf } from '../governance/independent-values.ts'
import {
  searchRereading,
  searchRereadingConfig,
  searchRewording,
  searchRewordingConfig,
} from './search-rewording.ts'
import { REREAD, searchSettings, searchSettingsPlugin } from './search-settings.ts'
import { sessionSettings } from './session-settings.ts'
import { sessionPermissionModes } from './permission-modes.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { bothEnded, elsewhereOf } from '../work-unit/elsewhere.ts'
import { HEEDED } from '../work-unit/heeded.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)

export const sessionAccessConfig = z
  .strictObject({
    maxPageBytes: positive.default(1048576),
    historyKinds: z.array(z.string().min(1)).default(() => [...LOCAL_CLIENT_HISTORY_KINDS]),
    defaultListLimit: positive.default(50),
    maxListLimit: positive.default(50),
    requestJournalFile: z
      .string()
      .refine(isAbsolute, 'requestJournalFile must be an absolute path'),
    requestQueueLimit: positive.default(DEFAULT_SESSION_INTAKE_LIMITS.maxPendingInputs),
    requestRetryDelaysMs: z
      .array(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER))
      .min(1)
      .default(() => [100, 300, 1000, 3000]),
    rewording: searchRewordingConfig,
    rereading: searchRereadingConfig,
  })
  .refine(config => config.defaultListLimit <= config.maxListLimit, {
    message: 'defaultListLimit must not exceed maxListLimit',
    path: ['defaultListLimit'],
  })

function targetTenantPrincipals(ctx: Context): TargetTenantPrincipals {
  const identity = accessIdentityOfCall(ctx)
  const actForMember = memberActingOfCall(ctx, identity)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
    async resume(tenant, login) {
      const issued = identity.resume(tenant, login)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

function instantOf(text: string | null): SessionListEntry['createdAt'] | undefined {
  if (text === null) return null
  const parsed = parseInstant(text)
  return parsed.ok ? parsed.value : undefined
}

function entryOf(item: SessionListItem): SessionListEntry | undefined {
  const createdAt = instantOf(item.createdAt)
  const lastActivityAt = instantOf(item.lastActivityAt)
  const archivedAt = instantOf(item.archivedAt)
  if (createdAt === undefined || lastActivityAt === undefined || archivedAt === undefined)
    return undefined
  const { session, lifecycle, title, archivedBy, relation, root, depth } = item
  const { attendance, definition, workspaces } = item
  return {
    session,
    createdAt,
    lastActivityAt,
    lifecycle,
    title,
    ...(item.pinned === true ? { pinned: true } : {}),
    ...(item.backgroundCalls === undefined ? {} : { backgroundCalls: item.backgroundCalls }),
    relation: relation.kind,
    parent: relation.kind === 'child' ? relation.parent : null,
    origin: relation.kind === 'handoff' ? relation.origin : null,
    root,
    depth,
    attendance,
    definition,
    ...(workspaces === undefined ? {} : { workspaces }),
    archivedAt,
    archivedBy,
  }
}

/** The filters of the protocol as the directory reads them: a null one narrows nothing. */
function filterOf(filters: ListFilters): SessionListFilter {
  const { relation, parent, attendance, definition, workspace } = filters
  return {
    ...(filters.conversations ? { conversations: true } : {}),
    ...(relation === null ? {} : { kind: relation }),
    ...(parent === null ? {} : { parent: parent as SessionId }),
    ...(attendance === null ? {} : { attendance }),
    ...(definition === null ? {} : { definition }),
    ...(workspace === null ? {} : { workspace }),
  }
}

// The archive times are the clock's ISO text in milliseconds, so a bound is put in that form; a
// bound finer than a millisecond is cut to it.
function boundOf(instant: Instant | null): string | null | undefined {
  if (instant === null) return null
  const millis = Date.parse(encodeInstant(instant))
  return Number.isNaN(millis) ? undefined : new Date(millis).toISOString()
}

async function pageOf(
  answer: Promise<Outcome<SessionListPage, SessionFailure>>,
): ReturnType<SessionListing['list']> {
  const result = await answer
  if ('failure' in result) {
    const { kind } = result.failure
    return { refused: kind === 'invalid' || kind === 'denied' ? kind : 'basis-unavailable' }
  }
  const items: SessionListEntry[] = []
  for (const item of result.ok.items) {
    const entry = entryOf(item)
    if (entry === undefined) return { refused: 'basis-unavailable' }
    items.push(entry)
  }
  return { ok: { ...result.ok, items } }
}

/** The place of one session, read off its own row of the directory. A session the list does not hold is its own. */
async function placeOf(
  directory: SessionDirectory<Principal>,
  { session, ...asker }: Parameters<SessionListing['place']>[0],
): ReturnType<SessionListing['place']> {
  const own = await directory.list({
    ...asker,
    after: null,
    limit: 1,
    reference: session,
    filter: { toReference: 'self' },
  })
  if ('failure' in own)
    return { refused: own.failure.kind === 'denied' ? 'denied' : 'basis-unavailable' }
  const relation = own.ok.items[0]?.relation ?? { kind: 'main' as const }
  return {
    ok: {
      conversation: relation.kind === 'child' ? (own.ok.items[0]?.root ?? session) : session,
      earlier: relation.kind === 'handoff' ? relation.origin : null,
      parent: relation.kind === 'child' ? relation.parent : null,
      title: own.ok.items[0]?.title ?? null,
    },
  }
}

export function sessionListingOf(directory: SessionDirectory<Principal>): SessionListing {
  return {
    place: input => placeOf(directory, input),
    list: ({ filter, withWorkspaces, ...input }) =>
      pageOf(
        directory.list({
          ...input,
          filter: filterOf(filter),
          ...(withWorkspaces ? { withWorkspaces } : {}),
        }),
      ),
    listArchived: async ({ filter, ...input }) => {
      const from = boundOf(input.from)
      const to = boundOf(input.to)
      if (from === undefined || to === undefined) return { refused: 'invalid' }
      return pageOf(directory.listArchived({ ...input, from, to, filter: filterOf(filter) }))
    },
  }
}

function definitionsOf(ctx: Context): DefinitionResolver | undefined {
  const mappings = ctx.get(definitionMappingsKey)
  if (mappings === undefined) return undefined
  return async (name, tenant) => {
    const tenantRef = tenantCodec.encode(tenant)
    if (tenantRef.ok)
      await (ctx.get(localityKey, false) as Locality | undefined)?.caughtUp(tenantRef.value)
    return startableDefinitionFor(mappings, { tenant }, name)
  }
}

/** The list of a tenant may have changed: by a session this process runs, or by one that another worker runs. */
export function sessionListChangesOf(ctx: Context): SessionListChanges | undefined {
  const own = ctx.get(sessionListChangesKey)
  if (own === undefined) return undefined
  const elsewhere = elsewhereOf(ctx, { participants: HEEDED.SESSIONS })
  return {
    subscribe: (tenant, listener) =>
      bothEnded(
        own.subscribe(tenant, listener),
        elsewhere(other => {
          if (other === tenant) listener.changed()
        }),
      ),
  }
}

export function prepareCreation(input: SessionCreateInput): SessionCreateInput {
  const { initialization } = contextInitialization(input as unknown as ContextCreation)
  return { ...input, creation: { ...input.creation, initialization } }
}

/** A request leaves the queue only once the commit that took it in is on disk: the queue file syncs itself. */
export function leavingOnDisk(journal: RequestJournal, pass: BeforeOutbound): RequestJournal {
  return {
    pending: journal.pending,
    close: () => journal.close(),
    async append(record) {
      if (record.kind === 'left' && !(await mayLeave(pass))) return false
      return journal.append(record)
    },
  }
}

const INJECTS = [accessRegistryKey, principalIssuerKey, OUTBOUND_GATE_KEY]

export function sessionAccessRowWith(
  prepare: (input: SessionCreateInput) => SessionCreateInput,
): Plugin.Object {
  const plugin = createSessionAccessPlugin({
    journal: async (config: z.infer<typeof sessionAccessConfig>, ctx) =>
      leavingOnDisk(await openRequestJournal(config.requestJournalFile), outboundGateOf(ctx)),
    principals: targetTenantPrincipals,
    facts: principalFacts,
    definitions: definitionsOf,
    defaultDefinition: ctx => ctx.get(definitionMappingsKey)?.defaultDefinition,
    listing: sessionListingOf,
    rewording: (ctx, { rewording }) => searchRewording(ctx, rewording),
    rereading: (ctx, { rereading }) =>
      searchRereading(ctx, rereading, async tenant => {
        const settings = ctx.get(tenantIndependentSettingsKey, false)
        return (await independentValuesOf(settings, tenant, searchSettings)).get(REREAD) === true
      }),
    causes: runFailureCauses,
    modelTargets,
    workspaceTargets,
    drbTargets,
    resourceSelections,
    loopTargets,
    loopSelections,
    openedWork,
    sessionSettings,
    denials: sessionDenials,
    keptValues,
    permissionModes: sessionPermissionModes,
    listChanges: sessionListChangesOf,
    prepareCreation: prepare,
  })
  return defineRow({
    row: 'session-access',
    implementation: 'real',
    swap: 'implementation',
    manifest: {
      provides: [],
      injects: INJECTS,
      sameProviderGroup: null,
    },
    lifecycle: { kind: 'none' },
    plugin: {
      ...plugin,
      inject: INJECTS,
      Config: sessionAccessConfig,
      async apply(ctx: Context, config: z.infer<typeof sessionAccessConfig>) {
        ctx.plugin(sessionCommandsPlugin(principalFacts))
        ctx.plugin(searchSettingsPlugin)
        await plugin.apply(ctx, config)
      },
    },
  })
}

export const sessionAccessRow = sessionAccessRowWith(prepareCreation)
