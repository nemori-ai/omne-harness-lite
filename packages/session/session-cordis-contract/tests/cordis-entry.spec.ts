import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as cordis from '@omne-harness/session-cordis-contract/cordis'
import {
  SessionAdoptionSourceService,
  SessionScopeLookupService,
  SessionService,
  SessionTransactionPortService,
  sessionKey,
  sessionScopeLookupKey,
} from '@omne-harness/session-cordis-contract/cordis'

const documentedPairs = {
  sessionKey: 'SessionService',
  sessionAccessCheckKey: 'SessionAccessCheckService',
  sessionTransactionsKey: 'SessionTransactionPortService',
  sessionPrincipalsKey: 'SessionInternalPrincipalsService',
  sessionDelegatedTransactionsKey: 'SessionDelegatedTransactionsService',
  sessionWorkPrincipalsKey: 'SessionWorkPrincipalsService',
  sessionWorkPortKey: 'SessionWorkPortService',
  sessionPrincipalBindingsKey: 'SessionPrincipalBindingsService',
  sessionScopeOwnersKey: 'SessionScopeOwnersService',
  sessionIdentityKey: 'SessionIdentityBridgeService',
  sessionEvidenceKey: 'SessionEvidenceBridgeService',
  sessionClockKey: 'SessionClockService',
  sessionIdleInputKey: 'SessionIdleInputService',
  sessionContextInputKey: 'SessionContextInputService',
  sessionNotifierKey: 'SessionNotifierService',
  sessionAgentDriveKey: 'AgentDrivePortService',
  sessionScopeReleaseKey: 'ScopeReleasePortService',
  sessionCallControlKey: 'SessionCallControlService',
  sessionCallStatesKey: 'SessionCallStatesService',
  sessionTenantsKey: 'SessionTenantSourceService',
  sessionAdoptionSourceKey: 'SessionAdoptionSourceService',
  sessionCursorSigningKey: 'SessionCursorSigningService',
  sessionReplayFactsKey: 'SessionReplayFactsService',
  sessionScopeLookupKey: 'SessionScopeLookupService',
  sessionAdoptedRequestsKey: 'SessionAdoptedRequestsService',
  sessionRequestContentsKey: 'SessionRequestContentsService',
  sessionExecutionLogKey: 'SessionExecutionLogService',
  sessionInputSourcesKey: 'SessionInputSourcesService',
  sessionMentionSourcesKey: 'SessionMentionSourcesService',
  sessionBeforeIntakeKey: 'SessionBeforeIntakeService',
  sessionContextBlocksKey: 'SessionContextBlocksService',
  sessionDerivedInputsKey: 'SessionDerivedInputsService',
  sessionHistoryIndexKey: 'SessionHistoryIndexService',
  sessionHistoryLogKey: 'SessionHistoryLogService',
  sessionSearchCursorsKey: 'SessionSearchCursorsService',
  sessionSearchKey: 'SessionSearchService',
  sessionHistoryMeaningKey: 'SessionHistoryMeaningService',
  sessionUtteranceResolverKey: 'SessionUtteranceResolverService',
} as const

const documentedKeys = {
  sessionKey: 'session',
  sessionAccessCheckKey: 'sessionAccessCheck',
  sessionTransactionsKey: 'sessionTransactions',
  sessionPrincipalsKey: 'sessionPrincipals',
  sessionDelegatedTransactionsKey: 'sessionDelegatedTransactions',
  sessionWorkPrincipalsKey: 'sessionWorkPrincipals',
  sessionWorkPortKey: 'sessionWorkPort',
  sessionPrincipalBindingsKey: 'sessionPrincipalBindings',
  sessionScopeOwnersKey: 'sessionScopeOwners',
  sessionIdentityKey: 'sessionIdentity',
  sessionEvidenceKey: 'sessionEvidence',
  sessionClockKey: 'sessionClock',
  sessionIdleInputKey: 'sessionIdleInput',
  sessionContextInputKey: 'sessionContextInput',
  sessionNotifierKey: 'sessionNotifier',
  sessionAgentDriveKey: 'sessionAgentDrive',
  sessionScopeReleaseKey: 'sessionScopeRelease',
  sessionCallControlKey: 'sessionCallControl',
  sessionCallStatesKey: 'sessionCallStates',
  sessionTenantsKey: 'sessionTenants',
  sessionAdoptionSourceKey: 'sessionAdoptionSource',
  sessionCursorSigningKey: 'sessionCursorSigning',
  sessionReplayFactsKey: 'sessionReplayFacts',
  sessionScopeLookupKey: 'sessionScopeLookup',
  sessionAdoptedRequestsKey: 'sessionAdoptedRequests',
  sessionRequestContentsKey: 'sessionRequestContents',
  sessionExecutionLogKey: 'sessionExecutionLog',
  sessionInputSourcesKey: 'sessionInputSources',
  sessionMentionSourcesKey: 'sessionMentionSources',
  sessionBeforeIntakeKey: 'sessionBeforeIntake',
  sessionContextBlocksKey: 'sessionContextBlocks',
  sessionUtteranceResolverKey: 'sessionUtteranceResolver',
  sessionDerivedInputsKey: 'sessionDerivedInputs',
  sessionHistoryIndexKey: 'sessionHistoryIndex',
  sessionHistoryLogKey: 'sessionHistoryLog',
  sessionSearchCursorsKey: 'sessionSearchCursors',
  sessionSearchKey: 'sessionSearch',
  sessionHistoryMeaningKey: 'sessionHistoryMeaning',
} as const

describe('the ./cordis entry', () => {
  it('exports exactly the documented classes and their keys, the plugins of the registration points and their names', () => {
    expect(Object.keys(cordis).sort()).toEqual(
      [
        ...Object.keys(documentedPairs),
        ...Object.values(documentedPairs),
        'sessionInputSourcesPlugin',
        'sessionBeforeIntakePlugin',
        'SESSION_INPUT_SOURCES_POINT',
        'SESSION_MENTION_SOURCES_POINT',
        'MENTION_SAYS_MOST',
        'mentionSourceName',
        'onceAnOpening',
        'SESSION_BEFORE_INTAKE_POINT',
        'SESSION_CONTEXT_BLOCKS_POINT',
        'SESSION_BLOCK_BYTES',
        'SESSION_CONTEXT_BLOCKS_EXAMPLE',
        'SESSION_CONTEXT_BLOCKS_TRIAL',
        'SESSION_UTTERANCE_RESOLVER_POINT',
        'DRIVEN_WORK_NEED',
        'listedWorkContribution',
        'listedWorkSchema',
      ].sort(),
    )
  })

  it('gives every key only by the provide of its class, with the text of the key table', () => {
    const entry = cordis as unknown as Record<string, unknown>
    for (const [key, className] of Object.entries(documentedPairs)) {
      const service = entry[className] as { provide: string }
      expect(entry[key]).toBe(service.provide)
      expect(service.provide).toBe(documentedKeys[key as keyof typeof documentedKeys])
      expect(Object.hasOwn(service, 'provide')).toBe(true)
    }
    expect(new Set(Object.values(documentedKeys)).size).toBe(Object.keys(documentedKeys).length)
  })

  it('does not export the superseded keys', () => {
    for (const name of [
      'sessionToolStartFenceKey',
      'sessionDeliveryReleaseKey',
      'ToolStartFencePortService',
      'DeliveryReleasePortService',
    ])
      expect(Object.keys(cordis)).not.toContain(name)
  })

  it('loads a real subclass under the session key and removes it on unload', async () => {
    class Probe extends SessionService<string> {
      readonly work = {} as SessionService<string>['work']
      readonly management = {} as SessionService<string>['management']
      readonly reconciliation = {} as SessionService<string>['reconciliation']
      readonly history = {} as SessionService<string>['history']
    }
    const ctx = new Context()
    const fiber = await ctx.plugin(Probe)
    expect(ctx.get(sessionKey)).toBeInstanceOf(Probe)
    expect(ctx.get(sessionKey)).toBeInstanceOf(Service)
    await fiber.dispose()
    expect(ctx.get(sessionKey)).toBeUndefined()
  })

  it('loads a subclass that omits the optional commitLog and plan, and one that gives them', async () => {
    class Transactions extends SessionTransactionPortService<string> {
      readonly commit = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['commit']
      readonly readWork = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['readWork']
      readonly readCurrentScope = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['readCurrentScope']
      readonly readCall = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['readCall']
      readonly readInput = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['readInput']
      readonly queryOperation = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['queryOperation']
      readonly queryControlOperation = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['queryControlOperation']
      readonly readModelSelection = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['readModelSelection']
      readonly commitEntries = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['commitEntries']
      readonly history = {} as SessionTransactionPortService<string>['history']
      readonly pending = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['pending']
      readonly references = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['references']
      readonly releasedScopes = (() =>
        undefined) as unknown as SessionTransactionPortService<string>['releasedScopes']
    }
    class Source extends SessionAdoptionSourceService<string> {
      readonly prepare = (() =>
        undefined) as unknown as SessionAdoptionSourceService<string>['prepare']
      override readonly plan = (() => undefined) as unknown as NonNullable<
        SessionAdoptionSourceService<string>['plan']
      >
    }
    const ctx = new Context()
    const transactions = await ctx.plugin(Transactions)
    const source = await ctx.plugin(Source)
    expect(ctx.get('sessionTransactions')).toBeInstanceOf(Transactions)
    expect(Object.hasOwn(ctx.get('sessionTransactions') ?? {}, 'commitLog')).toBe(false)
    expect(typeof ctx.get('sessionAdoptionSource')?.plan).toBe('function')
    await source.dispose()
    await transactions.dispose()
  })

  it('declares the scope lookup service by its key', () => {
    expect(sessionScopeLookupKey).toBe(SessionScopeLookupService.provide)
    expect(sessionScopeLookupKey).toBe('sessionScopeLookup')
  })
})
