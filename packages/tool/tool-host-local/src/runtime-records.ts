import type { Context } from '@deepseek-ai/cordis'
import { fail } from '@omne-harness/operation-result'
import {
  createToolAccounts,
  createToolLedger,
  createToolPositions,
  type ToolAccountsGuard,
  type ToolLedger,
  type ToolLedgerPorts,
} from '@omne-harness/tool'
import type {
  ToolAccounts,
  ToolChildren,
  ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import {
  ToolAccountsService,
  ToolCommandsService,
  ToolReadsService,
  ToolStartAuthorityService,
  ToolStartFenceService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { argumentLimitsOf, createLocalToolLedgerGuards } from './ledger-guards.ts'
import { createProgramDisposal, programFenceTarget, programGuardsOf } from './program-fence.ts'
import { createLocalStartCoordinator } from './start-coordinator.ts'
import type { RuntimeCompositionInput, RuntimeStages } from './runtime-composition.ts'

export type RuntimeRecords = Readonly<{
  ledger: ToolLedger<unknown, ToolMessageContentBlock>
  authority: ReturnType<typeof createLocalStartCoordinator<unknown>>
  accounts: ToolAccounts<unknown>
  children: ToolChildren<unknown>
}>

const NO_ACCOUNTS_GUARD: ToolAccountsGuard<unknown> = {
  qualify: () =>
    Promise.resolve({ kind: 'unavailable', diagnostic: 'this host has no usage reader policy' }),
}

export function createRuntimeRecords(
  input: RuntimeCompositionInput,
  stages: RuntimeStages,
  schedule: Parameters<typeof createProgramDisposal>[0]['schedule'],
): RuntimeRecords {
  // TL-66: a program call starts under the guard of its position and behind no barrier of its program.
  const target = programFenceTarget(input.store, input.access.target)
  const authority = createLocalStartCoordinator({
    store: input.store,
    access: input.access.start,
    target,
    guardsOf: request => [...input.guardsOf(request), ...programGuardsOf(request)],
    permitRequirements: input.permitRequirements,
    commitAttempts: input.configuration.ledgerCommitAttempts,
  })
  const guards = createLocalToolLedgerGuards({
    access: { ...input.access, target },
    sources: input.sources,
    bindings: stages.bindings,
    grants: input.grants,
    ...(input.argumentBytes === undefined
      ? {}
      : { budgets: { arguments: argumentLimitsOf(input.argumentBytes) } }),
  })
  const ports: ToolLedgerPorts<unknown> = {
    controlSubjects: input.controlSubjects,
    content: input.content,
    ...(input.bodySchemas === undefined ? {} : { bodySchemas: input.bodySchemas }),
    bodies: input.bodies,
    releaseInspection: stages.environments,
    decisions: {
      resolve: request =>
        input.decisions?.()?.resolve(request) ??
        Promise.resolve(
          fail({
            kind: 'unavailable' as const,
            dependency: 'toolDecisions',
            diagnostic: 'toolDecisions.resolve is not provided by this host',
          }),
        ),
    },
  }
  const ledger = createToolLedger(input.store, guards, input.clock, input.configuration, ports)
  const accounts = createToolAccounts(input.store, input.access.accounts ?? NO_ACCOUNTS_GUARD)
  const children = createToolPositions<unknown>({
    store: input.store,
    access: input.access.guard,
    commitAttempts: input.configuration.ledgerCommitAttempts,
    clock: input.clock,
    lookup: ledger.reads.lookup,
    ...createProgramDisposal({ moveGuard: authority.moveOwn, commands: ledger.commands, schedule }),
  })
  return { ledger, authority, accounts, children }
}

export function publishRuntimeRecords(ctx: Context, records: RuntimeRecords): void {
  const { ledger, authority, accounts } = records
  class Commands extends ToolCommandsService<unknown, ToolMessageContentBlock> {
    admit = ledger.commands.admit
    control = ledger.commands.control
    acceptDecision = ledger.commands.acceptDecision
    acceptResource = ledger.commands.acceptResource
    releaseDelivery = ledger.commands.releaseDelivery
    releasePlaceholder = ledger.commands.releasePlaceholder
    scanPending = ledger.commands.scanPending
    loadRecovery = ledger.commands.loadRecovery
    claim = ledger.commands.claim
    planPreparation = ledger.commands.planPreparation
    prepared = ledger.commands.prepared
    enqueue = ledger.commands.enqueue
    prepareStart = ledger.commands.prepareStart
    prepareResume = ledger.commands.prepareResume
    rejectPending = ledger.commands.rejectPending
    recordStart = ledger.commands.recordStart
    preserveProcess = ledger.commands.preserveProcess
    openWait = ledger.commands.openWait
    attachRegistration = ledger.commands.attachRegistration
    attachResource = ledger.commands.attachResource
    planSuspension = ledger.commands.planSuspension
    suspend = ledger.commands.suspend
    preserveResult = ledger.commands.preserveResult
    recordResponse = ledger.commands.recordResponse
    closeWait = ledger.commands.closeWait
    recordControl = ledger.commands.recordControl
    receiveFacts = ledger.commands.receiveFacts
    recordFactAcknowledgement = ledger.commands.recordFactAcknowledgement
    recordScheduling = ledger.commands.recordScheduling
    recordAccount = ledger.commands.recordAccount
    planRelease = ledger.commands.planRelease
    recordRelease = ledger.commands.recordRelease
    recordLateFact = ledger.commands.recordLateFact
    recordLateResult = ledger.commands.recordLateResult
    settleLost = ledger.commands.settleLost
    recordTask = ledger.commands.recordTask
  }
  class Reads extends ToolReadsService<unknown, ToolMessageContentBlock> {
    lookup = ledger.reads.lookup
    state = ledger.reads.state
    operation = ledger.reads.operation
    result = ledger.reads.result
    process = ledger.reads.process
    wait = ledger.reads.wait
    diagnostics = ledger.reads.diagnostics
    account = ledger.reads.account
    content = ledger.reads.content
    body = ledger.reads.body
    output = ledger.reads.output
  }
  class Authority extends ToolStartAuthorityService<unknown> {
    exclude = authority.exclude
    prepare = authority.prepare
    consume = authority.consume
    inspect = authority.inspect
    invalidate = authority.invalidate
  }
  class Fence extends ToolStartFenceService<unknown> {
    invalidate = authority.invalidate
  }
  class Accounts extends ToolAccountsService<unknown> {
    list = accounts.list
  }
  new Commands(ctx)
  new Reads(ctx)
  new Authority(ctx)
  new Fence(ctx)
  new Accounts(ctx)
}
