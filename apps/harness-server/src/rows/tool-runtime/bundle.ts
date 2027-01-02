import { defaultResultPolicy } from '@omne-harness/tool-contract/provider'
import { TOOL_READ_ARGUMENTS } from '../../entry/tool-read-budget.ts'
import { argumentsCheckOf } from '../tool-bindings/arguments-check.ts'
import { releaseCatalogViewOf } from '../tool-bindings/catalog-view.ts'
import { toolPlacesOf } from './tool-places.ts'
import type { Context } from '@deepseek-ai/cordis'
import { createRecoveryAccess } from '@omne-harness/execution-environment-contract'
import { isHeldNow } from '../tool-host/held-now.ts'
import { canonicalDigest } from '@omne-harness/tool'
import {
  toolBindingsKey,
  toolCatalogKey,
  toolFileComparersKey,
  toolStartAuthorityKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import { createFileComparers, createLocalInvocationSource } from '@omne-harness/tool-host-local'
import {
  createLocalToolRuntimePlugins,
  type LocalToolRuntimeInput,
} from '@omne-harness/tool-host-local/cordis'
import { admitMaintainer } from '../../entry/execution-authorities.ts'
import { sourcedEntriesOf, sourceListsName } from '../../entry/tool-entry-sources.ts'
import { runTimeOf } from '../../entry/time.ts'
import { releaseCurrentDefinitions, releaseOf, wholeReleaseOf } from '../../entry/tool-release.ts'
import {
  PROGRAM_PARENTS,
  isReleaseToolRequest,
  isReleaseToolsRequest,
} from '../../entry/tool-forward-requests.ts'
import {
  admittedTargetResidency,
  currentTargetResidency,
  withTargetResidency,
} from './target-policy.ts'
import { createReleaseToolIdentity, releasePrincipalCodec } from './access.ts'
import { toolCrossing } from './crossing.ts'
import { REPLY_CAPACITY_BYTES } from '../../reply-limits.ts'
import { connectStandingIn } from './connect-standing.ts'
import { slotStandings } from '../../slot-standing.ts'
import { filesTouchedBySession } from './files-touched.ts'
import { seenFilesOf } from './seen-files.ts'
import { sessionWorkOf } from './session-work.ts'
import type { ToolRuntimeConfig } from './config.ts'
import { callSettledIn } from '../workspace/file-news.ts'
import { toolChangesKept } from '../workspace/tool-changes.ts'
import { endpointMayCome } from '../mcp/plugin-clients.ts'
import { sessionActionStandingKey } from '../authorization/action-standing.ts'
import { standingSourcesOf } from './call-standing.ts'
import { createReleaseEnvironment } from './environment.ts'
import { createVideoReader } from '@omne-harness/media-adapters'
import { releaseVideoReader } from '../video-decoder.ts'
import {
  lateBodyStore,
  lateStore,
  toolRuntimeHolder,
  type ToolRuntimeBundle,
  type ToolRuntimeHolder,
} from './holder.ts'
import { runScopeGrants } from './scope.ts'
import { releaseToolDecisions } from './decision-routes.ts'

const OWNER = '@omne-harness/harness-server'

export function releasePermitRequirements(
  root: Context,
  identity: ReturnType<typeof createReleaseToolIdentity>,
): LocalToolRuntimeInput['permitRequirements'] {
  return {
    async check(input) {
      const release = releaseOf(root)
      if (release.kind !== 'trusted')
        return { kind: 'unavailable', diagnostic: 'release snapshot unavailable' }
      const availability = input.request.availability
      const name = availability.definition.name
      const inRelease =
        availability.kind === 'available' &&
        availability.layer.kind === 'official' &&
        release.manifest.entries.some(entry => entry.asset.name === name)
      // A tool a tenant holds starts only for that tenant, and only while it still holds that version.
      const heldNow =
        availability.kind === 'available' &&
        isHeldNow(root, input.tenant, {
          layer: availability.layer,
          asset: { name, adoption: availability.definition.adoption },
        })
      const listed = sourceListsName(sourcedEntriesOf(root), input, availability)
      if (!inRelease && !heldNow && !listed)
        return {
          kind: 'unavailable',
          diagnostic:
            'not a release built-in tool, a tool the tenant holds now, or an entry of a source now in service',
        }
      // Whether this was allowed was judged where it began: the Agent's admission, or the entry for a person.
      const caller = await identity.caller(input.principal, input.tenant)
      if (caller.kind === 'unavailable')
        return {
          kind: 'unavailable',
          diagnostic: `the session work principal could not be verified: ${caller.diagnostic}`,
        }
      if (caller.kind === 'denied')
        return { kind: 'unavailable', diagnostic: 'not a session work principal of the tenant' }
      return {
        kind: 'not-required',
        source: {
          owner: OWNER,
          record: `release-tool-permit:${input.call}`,
          revision: release.generation,
          digest: canonicalDigest({ call: input.call, request: input.request }),
        },
      }
    },
  }
}

export type ToolLostContact = NonNullable<LocalToolRuntimeInput['lostContact']>

/** Each call reads videos over its own products when the release has a decoder; without one Files says so. */
function withReader(
  input: LocalToolRuntimeInput['environment'],
  decoder: ReturnType<typeof releaseVideoReader>,
): LocalToolRuntimeInput['environment'] {
  return decoder === null
    ? input
    : { ...input, reader: media => createVideoReader({ media, decoder }) }
}

function inputFor(
  root: Context,
  holder: ToolRuntimeHolder,
  config: ToolRuntimeConfig,
  lostContact: ToolLostContact | undefined,
) {
  const identity = createReleaseToolIdentity(holder)
  const store = lateStore(holder)
  const view = () => releaseCatalogViewOf(root)
  const sourced = () => sourcedEntriesOf(root)
  const residency = currentTargetResidency(view, sourced)
  const sources = createLocalInvocationSource({
    store,
    authority: identity.sourceAuthority,
    principalCodec: releasePrincipalCodec,
    definitions: releaseCurrentDefinitions(root),
    commitAttempts: config.configuration.ledgerCommitAttempts,
    filesTouched: filesTouchedBySession(root),
    outcomes: () => holder.outcomes ?? undefined,
    forwarding: {
      authority: () => root.get(toolStartAuthorityKey, false),
      isParent: request => isReleaseToolsRequest(releaseOf(root), request),
      results: {
        access: identity.access.guard,
        policy: defaultResultPolicy,
        pageBytes: config.configuration.resultPageBytes,
      },
    },
    programs: {
      authority: () => root.get(toolStartAuthorityKey, false),
      isParent: request =>
        PROGRAM_PARENTS.some(name => isReleaseToolRequest(releaseOf(root), request, name)),
      children: () => holder.bundle?.value.children(),
    },
  })
  const recoveryAccess = createRecoveryAccess()
  admitMaintainer(root, recoveryAccess)
  const environment = createReleaseEnvironment(holder, identity, {
    ...standingSourcesOf(root),
    commitAttempts: config.configuration.ledgerCommitAttempts,
    schemaProvider: () => holder.schemaProvider,
    places: toolPlacesOf(root),
    checkArguments: argumentsCheckOf(root),
    standing: () => root.get(sessionActionStandingKey, false),
    connects: connectStandingIn(root),
    warn: text => root.logger('tool-runtime').warn(text),
    settledIn: instance => callSettledIn(root, instance),
  })
  const decisions = releaseToolDecisions(root)
  const input: LocalToolRuntimeInput = {
    store,
    bodySchemas: {
      check: (schema, read) =>
        holder.bodySchemas?.check(schema, read) ??
        Promise.resolve({
          failure: {
            kind: 'unavailable',
            dependency: 'body-schema',
            diagnostic: 'tool-records body schema provider is not mounted',
          },
        }),
    },
    bodies: {
      store: lateBodyStore(holder),
      permitKey: holder.bodyPermitKey,
      clock: holder.bodyClock,
    },
    content: null,
    sources: { ...sources, guard: withTargetResidency(sources.guard, store, residency) },
    access: {
      ...identity.access,
      target: admittedTargetResidency(store, residency, {
        view,
        sourced,
        mayStillCome: (tenant, name) => endpointMayCome(root, tenant, name),
        release: () => wholeReleaseOf(root),
      }),
    },
    subjects: identity.subjects,
    grants: runScopeGrants(),
    guardsOf: () => [],
    permitRequirements: releasePermitRequirements(root, identity),
    clock: holder.clock,
    configuration: { ...config.configuration, readResultArguments: TOOL_READ_ARGUMENTS },
    bindings: () => root.get(toolBindingsKey) as ReturnType<LocalToolRuntimeInput['bindings']>,
    catalog: () => root.get(toolCatalogKey),
    decisions: () => decisions,
    environment: withReader(
      {
        ...environment.input,
        seenFiles: seenFilesOf(root, config.seenFiles),
        comparers: createFileComparers({
          ...config.comparedFiles,
          time: runTimeOf(root),
          lend: extension => root.get(toolFileComparersKey, false)?.lend(extension) ?? null,
        }),
      },
      releaseVideoReader(config.video),
    ),
    capacity: config.capacity,
    argumentBytes: REPLY_CAPACITY_BYTES,
    observersPerCall: config.observersPerCall,
    observerQueueFrames: config.observerQueueFrames,
    observerResidenceMs: config.observerResidenceMs,
    recoveryAccess,
    fileChanges: {
      keeper: toolChangesKept(root, config.untoldChanges.authorWaitMs),
      atMost: config.untoldChanges.pendingCalls,
    },
    ...(lostContact === undefined ? {} : { lostContact }),
    crossing: local =>
      toolCrossing({
        standings: slotStandings,
        peers: holder.sql?.peers,
        sessionOf: principal => sessionWorkOf(principal)?.session,
        issue: async (tenant, session) => {
          const issued = await identity.subjects.resolveSessionWork({ tenant, session })
          return 'ok' in issued ? issued.ok : undefined
        },
      })(local),
  }
  return input
}

export function ensureToolRuntimeBundle(
  ctx: Context,
  config: ToolRuntimeConfig,
  lostContact?: ToolLostContact,
): ToolRuntimeBundle {
  const holder = toolRuntimeHolder(ctx)
  const digest = canonicalDigest(config)
  if (holder.bundle !== null) {
    if (holder.bundle.configDigest !== digest)
      throw new Error('tool runtime: this run already built its bundle with another configuration')
    return holder.bundle.value
  }
  const input = inputFor(ctx.root, holder, config, lostContact)
  const value = Object.freeze({
    ...createLocalToolRuntimePlugins(input),
    programSources: () => input.sources.programs,
  })
  holder.bundle = Object.freeze({ value, configDigest: digest })
  holder.resolve(value)
  return value
}
