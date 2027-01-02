import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { principalVerifierKey } from '@omne-harness/identity/cordis'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import {
  runtimeContextKey,
  runtimeContextReaderEligibilityKey,
  runtimeContextTenantScopeKey,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { createPassagesSource, PASSAGES_MENTION_SOURCE } from '@omne-harness/session-adapters'
import {
  contributedSeats,
  createSessionContextHolder,
  createSessionContextTranslation,
} from '@omne-harness/session-adapters/cordis'
import {
  SessionContextBlocksService,
  sessionContextBlocksKey,
  sessionKey,
  sessionReplayFactsKey,
  sessionScopeLookupKey,
  sessionWorkPrincipalsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { z } from 'zod'
import { storageKey, tenantDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { definitionMappingsKey } from '../agent-adoptions/definition-mappings.ts'
import { sessionModesPrincipalsKey } from '../../entry/session-modes-principals.ts'
import { defaultModesOf } from '../session-conditions/index.ts'
import { SessionModesInstallation, sessionModesInstallationKey } from './modes.ts'
import { blockContributors } from './block-contributors.ts'
import { readWorkspaceGuidance } from './workspace-guidance.ts'
import {
  reachingTargets,
  SessionWorkingDirectory,
  sessionWorkingDirectoryKey,
} from './working-directory.ts'
import { pinnedDirectory } from '../../entry/tool-requests.ts'
import { sessionReadingOf } from './session-reading.ts'
import { instancesOf } from '../session-others-changed/ports.ts'
import { mountStepInstances } from '../workspace/step-instances.ts'
import { workspaceOutsideFilesKey } from '../workspace-outside-files/service.ts'
import { workspaceTargets } from '../session-access/workspace-targets.ts'
import { mentionHost } from './mention-host.ts'
import { sessionMentionSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import { attachedNowOf } from '../drb-session/attached-change.ts'
import { drbDirectoryTargets } from '../drb-session/targets.ts'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { adoptedContextDefinitions } from '../../assembly/context-definitions.ts'
import { defineRow } from '../../row.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { sessionClosedCommands } from './closed-commands.ts'
import { recentToolCallsSessionBlock } from './recent-tool-calls-block.ts'
import {
  BACKGROUND_CALLS_BLOCK,
  backgroundCallsBlock,
  LINEAGE_BLOCK,
  lineageBlock,
} from './thread-blocks.ts'
import { outputTokenBudgetSessionBlock } from '../model-profiles/output-token-budget-block.ts'
import { browserLiveSessionBlock } from '../browser/live-block.ts'

const positive = z.number().int().positive()
export const sessionAd03Config = z.strictObject({
  scopeIndexEntries: positive,
  pageBytes: positive,
  /** Where a session with no workspace attached works: the real path of the server's directory. */
  defaultDirectory: z.string().min(1),
  /** How much of its earlier sessions and of the calls in the background a session is told. */
  thread: z.strictObject({
    recentSessions: positive,
    backgroundCalls: positive,
    charactersOfEach: positive,
  }),
})
export type SessionAd03Config = z.output<typeof sessionAd03Config>

const INJECTS = [
  dynamisKey,
  sessionWorkPrincipalsKey,
  sessionModesPrincipalsKey,
  principalVerifierKey,
  runtimeContextKey,
  sessionKey,
  storageKey,
  tenantDomainLookupKey,
  definitionMappingsKey,
]

const plugin: Plugin.Object = {
  name: 'session-ad03',
  inject: INJECTS,
  Config: sessionAd03Config,
  async apply(ctx: Context, config: SessionAd03Config) {
    const coordinator = coordinatorPrincipalsOf(ctx)
    const points = new SessionContextBlocksService(ctx, tenantScope)
    for (const block of [
      recentToolCallsSessionBlock(ctx),
      outputTokenBudgetSessionBlock(ctx),
      browserLiveSessionBlock(ctx),
    ])
      points.register(block.born.key, block)
    const telling = { told: config.thread, pageBytes: config.pageBytes }
    points.register(LINEAGE_BLOCK, lineageBlock(ctx, telling))
    points.register(BACKGROUND_CALLS_BLOCK, backgroundCallsBlock(ctx, telling))
    const modes = new SessionModesInstallation(ctx, {
      coordinator,
      principals: ctx[sessionModesPrincipalsKey],
      verifier: ctx[principalVerifierKey],
      defaultModes: defaultModesOf(ctx[definitionMappingsKey]),
      closed: sessionClosedCommands(ctx),
      blocks: {
        standing: tenant => points.current(tenant),
        ...blockContributors(ctx),
      },
      // The modes producer is mounted before the scope is restored; the working directory is
      // declared by the scope's own registration and comes back with it.
      recoverSession: input => bundle.recoverSession(input),
    })
    const bundle = createSessionContextHolder<unknown>({
      coordinator,
      registrationApplied: async ({ tenant, session, keys, ended }) => {
        if (ended || !keys.includes('session.modes')) return
        const refreshed = await modes.refresh(tenant, session)
        if (refreshed.kind !== 'refreshed')
          ctx
            .logger('session-ad03-modes')
            .warn(`confirmed registration refresh answered ${refreshed.kind}`)
      },
      translation: createSessionContextTranslation(adoptedContextDefinitions),
      // A Session scope hangs under the tenant-level scope while that scope has a holder.
      parentScope: tenant => ctx.get(runtimeContextTenantScopeKey)?.scopeOf(tenant),
      scopeIndexEntries: config.scopeIndexEntries,
      pageBytes: config.pageBytes,
    })
    new SessionWorkingDirectory(ctx, {
      defaultDirectory: config.defaultDirectory,
      guidance: readWorkspaceGuidance,
      targets: () =>
        reachingTargets(workspaceTargets(ctx), () => ctx.get(workspaceOutsideFilesKey)),
      drbTargets: () => drbDirectoryTargets(ctx),
      attachedNow: input => attachedNowOf(ctx, input),
      recover: input => modes.recoverSession(input),
      settle: async ({ tenant, session, scope, snapshot }) => {
        const { residents, definition, run, revisions, contextRecords } = snapshot
        if (residents === undefined || definition === undefined) return []
        if (run === undefined || revisions === undefined) return []
        const seats = contributedSeats(contextRecords ?? [], scope)
        return modes.settle(tenant, {
          session,
          scope,
          work: { ...snapshot, residents, definition, run, revisions },
          seats,
        })
      },
    })
    const reading = sessionReadingOf(ctx)
    mountStepInstances(ctx, async (tenant, session) => {
      const work = await reading.workOf(tenant, session)
      const at = work === null ? null : await reading.directoryOf(tenant, work)
      if (at === null) return null
      const placed = pinnedDirectory(at)
      const directory =
        'ok' in placed && placed.ok.kind === 'pinned' ? placed.ok.directory : undefined
      const principal = await reading.asSession(tenant, session)
      return { principal, instances: instancesOf(at), directory }
    })
    ctx.inject([sessionMentionSourcesKey], child => {
      child.sessionMentionSources.workFor(mentionHost(child))
      const reader = child.intercept(sessionKey, { caller: 'reader' })
      child.sessionMentionSources.register(
        PASSAGES_MENTION_SOURCE,
        createPassagesSource(() => reader.get(sessionKey, false)?.history),
      )
    })
    await ctx.plugin(bundle.holder)
    await ctx.plugin(bundle.replay)
    await ctx.plugin(bundle.facts)
  },
}

export const sessionAd03Row = defineRow({
  row: 'session-ad03',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      runtimeContextReaderEligibilityKey,
      sessionReplayFactsKey,
      sessionScopeLookupKey,
      sessionModesInstallationKey,
      sessionWorkingDirectoryKey,
      sessionContextBlocksKey,
    ],
    injects: INJECTS,
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
