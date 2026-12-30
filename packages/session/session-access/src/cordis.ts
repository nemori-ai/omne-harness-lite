import type { Context, Plugin } from '@deepseek-ai/cordis'
import type {
  InProcessAnswer,
  InProcessCall,
  Principal,
} from '@omne-harness/access-cordis-contract'
import {
  accessCallsKey,
  accessRegistryKey,
  defineAccessPlugin,
  type AccessCallsService,
} from '@omne-harness/access-cordis-contract/cordis'
import type {
  MentionSearch,
  SessionDirectory,
  SessionManagement,
} from '@omne-harness/session-contract'
import {
  sessionInputSourcesKey,
  sessionKey,
  sessionMentionSourcesKey,
  sessionSearchKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import type { SessionObservation } from '@omne-harness/session-observation'
import { sessionObservationKey } from '@omne-harness/session-observation/cordis'
import { sessionProtocol } from '@omne-harness/session-protocol'
import type { HistorySearch } from '@omne-harness/session-search'
import { createSessionContribution } from './contribution.ts'
import { MEMBER_INPUT_SOURCE } from './member-source.ts'
import type {
  DefinitionResolver,
  PrincipalFacts,
  RequestJournal,
  ModelTargets,
  DrbTargets,
  ResourceSelections,
  WorkspaceTargets,
  KeptValues,
  LoopSelections,
  OpenedWork,
  SessionSettings,
  LoopTargets,
  RunFailureCauses,
  SearchRereading,
  SearchRewording,
  SessionAccessFaces,
  SessionAccessSettings,
  SessionListChanges,
  SessionListing,
  SessionDenials,
  SessionPermissionModes,
  TargetTenantPrincipals,
} from './ports.ts'
import { createRequestDrain } from './request-drain.ts'
import { admitRequest } from './send-input.ts'

export type SessionCreateInput = Parameters<SessionManagement<Principal>['create']>[0]

export type SessionAccessPluginInput<S = SessionAccessSettings> = Readonly<{
  journal: (settings: S, ctx: Context) => Promise<RequestJournal>
  principals: (ctx: Context) => TargetTenantPrincipals
  facts: PrincipalFacts
  definitions: (ctx: Context) => DefinitionResolver | undefined
  defaultDefinition?: (ctx: Context) => string | undefined
  listing: (directory: SessionDirectory<Principal>) => SessionListing
  rewording?: (ctx: Context, settings: S) => SearchRewording | undefined
  rereading?: (ctx: Context, settings: S) => SearchRereading | undefined
  causes?: (ctx: Context) => RunFailureCauses | undefined
  /** How a model route resolves for a selection; the release adapts Model's profiles to it. */
  modelTargets?: (ctx: Context) => ModelTargets | undefined
  /** Whether an instance, or a DRB, may be selected; the release adapts its owner's verification. */
  workspaceTargets?: (ctx: Context) => WorkspaceTargets | undefined
  drbTargets?: (ctx: Context) => DrbTargets | undefined
  /** The resource a session stands at and its working directory; the release reads them. */
  resourceSelections?: (ctx: Context) => ResourceSelections | undefined
  /** Whether a name is a loop definition the tenant can select now; the release asks Agent's assets. */
  loopTargets?: (ctx: Context) => LoopTargets | undefined
  /** The loop a session has selected; the release reads it from the work. */
  loopSelections?: (ctx: Context) => LoopSelections | undefined
  openedWork?: (ctx: Context) => OpenedWork | undefined
  sessionSettings?: (ctx: Context) => SessionSettings | undefined
  denials?: (ctx: Context) => SessionDenials | undefined
  keptValues?: (ctx: Context) => KeptValues | undefined
  permissionModes?: (ctx: Context) => SessionPermissionModes | undefined
  listChanges?: (ctx: Context) => SessionListChanges | undefined
  prepareCreation?: (input: SessionCreateInput) => SessionCreateInput
}>

const SESSION_ACCESS_PLUGIN = 'session-access'
const NOT_EXECUTED: InProcessAnswer = Object.freeze({ kind: 'not-executed', reason: 'unavailable' })

function sessionOf(ctx: Context, caller: 'intake' | 'reader'): SessionService | undefined {
  return ctx.intercept(sessionKey, { caller }).get(sessionKey)
}

function facesOf(
  ctx: Context,
  prepare: SessionAccessPluginInput['prepareCreation'],
): SessionAccessFaces | undefined {
  const intake = sessionOf(ctx, 'intake')
  const reader = sessionOf(ctx, 'reader')
  if (intake === undefined || reader === undefined) return undefined
  const { management, work } = intake
  const { history } = reader
  return {
    management: {
      create: creation => management.create(prepare === undefined ? creation : prepare(creation)),
      interrupt: urgent => management.interrupt(urgent),
      change: declared => management.change(declared),
      recordCommand: given => management.recordCommand(given),
    },
    work,
    history,
  }
}

export function createSessionAccessPlugin<S extends SessionAccessSettings>(
  input: SessionAccessPluginInput<S>,
): Plugin.Object {
  return {
    name: SESSION_ACCESS_PLUGIN,
    inject: [accessRegistryKey],
    async apply(ctx: Context, settings: S) {
      // The source registers when the point is there; until then an input answers unavailable.
      ctx.plugin({
        name: `${SESSION_ACCESS_PLUGIN}.member-source`,
        inject: [sessionInputSourcesKey],
        apply: scope => scope.sessionInputSources.register(MEMBER_INPUT_SOURCE),
      })
      const principals = input.principals(ctx)
      const faces = () => facesOf(ctx, input.prepareCreation)
      const perform = async (call: InProcessCall): Promise<InProcessAnswer> => {
        const calls = ctx.get(accessCallsKey) as AccessCallsService | undefined
        return calls === undefined ? NOT_EXECUTED : calls.call(call)
      }
      const opening = input.journal(settings, ctx)
      let drain: ReturnType<typeof createRequestDrain> | undefined
      ctx.effect(() => async () => {
        drain?.stop()
        const opened = await opening.catch(() => undefined)
        await opened?.close()
      })
      const journal = await opening
      if (ctx.fiber.uid === null) return
      const requests = createRequestDrain({
        journal,
        admit: request => admitRequest({ principals, facts: input.facts, faces, perform }, request),
        limit: settings.requestQueueLimit,
        retryDelaysMs: settings.requestRetryDelaysMs,
      })
      drain = requests
      ctx.plugin(
        defineAccessPlugin({
          name: `${SESSION_ACCESS_PLUGIN}.contribution`,
          protocol: sessionProtocol,
          handlers: provide =>
            createSessionContribution({
              faces,
              observation: () =>
                provide(sessionObservationKey) as SessionObservation<Principal> | undefined,
              definitions: () => input.definitions(ctx),
              defaultDefinition: () => input.defaultDefinition?.(ctx),
              listing: () => {
                const directory = sessionOf(ctx, 'reader')?.directory
                return directory === undefined ? undefined : input.listing(directory)
              },
              searching: () => provide(sessionSearchKey) as HistorySearch<Principal> | undefined,
              rewording: () => input.rewording?.(ctx, settings),
              rereading: () => input.rereading?.(ctx, settings),
              causes: () => input.causes?.(ctx),
              modelTargets: () => input.modelTargets?.(ctx),
              workspaceTargets: () => input.workspaceTargets?.(ctx),
              drbTargets: () => input.drbTargets?.(ctx),
              resourceSelections: () => input.resourceSelections?.(ctx),
              loopTargets: () => input.loopTargets?.(ctx),
              loopSelections: () => input.loopSelections?.(ctx),
              openedWork: () => input.openedWork?.(ctx),
              sessionSettings: () => input.sessionSettings?.(ctx),
              denials: () => input.denials?.(ctx),
              mentions: () =>
                provide(sessionMentionSourcesKey) as MentionSearch<Principal> | undefined,
              keptValues: () => input.keptValues?.(ctx),
              permissionModes: () => input.permissionModes?.(ctx),
              listChanges: () => input.listChanges?.(ctx),
              principals,
              facts: input.facts,
              settings,
              requests,
            }),
        }),
      )
    },
  }
}
