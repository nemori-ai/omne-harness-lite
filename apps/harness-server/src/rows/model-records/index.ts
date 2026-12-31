import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import {
  principalIssuerKey,
  principalVerifierKey,
  tenantStandingKey,
} from '@omne-harness/identity/cordis'
import type {
  CredentialPort,
  ModelClock,
  ModelCommands,
} from '@omne-harness/model-contract/provider'
import {
  modelClockKey,
  modelCommandsKey,
  modelDiagnosticsKey,
  modelDispatchFactsKey,
  modelSendBoundaryKey,
} from '@omne-harness/model-cordis-contract/cordis'
import { createModelSendStagePlugin } from '@omne-harness/model-host-local/cordis'
import type {
  ModelMaterializationEvidenceReader,
  ModelReceiveEvidenceReader,
  RequestDisclosure,
} from '@omne-harness/model-host-local'
import { createSqlModelRecordsPlugin } from '@omne-harness/model-storage-sql/cordis'
import {
  createModelInitialRun,
  type ModelInitialRunAdopt,
  type ModelCommandsEvidence,
  type ModelInitialExecution,
} from '@omne-harness/model/commands'
import {
  resolveModelInvocationRef,
  type ModelFailure,
  type ModelReferenceFailure,
} from '@omne-harness/model-contract'
import type { TiktokenExecutor } from '@omne-harness/tokenizer-tiktoken'
import { modelTokenizersKey, type ModelTokenizers } from '@omne-harness/tokenizer-tiktoken/cordis'
import type { SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import {
  sessionDomainLookupKey,
  slotDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'
import { unitsOf } from '@omne-harness/sqlite-provider/cordis'
import { currentForReader } from '../../entry/runtime-context-trust.ts'
import {
  createSlotReads,
  localityKey,
  type Locality,
  type SlotReads,
} from '../../locality/index.ts'
import { qualifyingReads } from '../../model/commands-qualifying.ts'
import { MODEL_SLOT_READS_TOPIC, modelSlotOps } from '../../model/slot-reads.ts'
import { mountReads } from './diagnostics.ts'
import { toolResultDisclosureOf } from '../../model/tool-result-disclosure.ts'
import { agentCustodyOf, createModelEvidence } from '../../model/evidence.ts'
import { compactionEvidenceOf } from '../../model/compaction-evidence.ts'
import { layModelCrossingGround, layModelSlotReads, modelRecordsPortOf } from '../../model/ports.ts'
import { observationTiming } from '../../model/observation.ts'
import { createModelQualification } from '../../model/qualification.ts'
import { officialSendSources } from '../../model/sources.ts'
import { releaseFamilies } from '../../model/families.ts'
import { OUTBOUND_GATE_KEY, mayLeave, outboundGateOf, scopeOfTenant } from '../../outbound-gate.ts'
import { defineRow } from '../../row.ts'
import { providerRoutes } from '../../assets/model-providers.ts'
import { credentialLayerSupplier } from '../../model/credential-layer.ts'
import { SLOT_DOMAIN_PARTICIPANTS, compositeManifestDigest } from '../session-storage/composite.ts'
import { sessionOfExecution } from '../session-adapters/run-of-execution.ts'
import { storageCatalog } from '../storage/catalog.ts'
import { LIVE_OPEN_MS } from '../../local/operator-defaults.ts'
import { modelRecordsConfig, type ModelRecordsConfig } from './config.ts'
import { slot } from './slot.ts'

const INJECT = [
  storageKey,
  slotDomainLookupKey,
  modelClockKey,
  principalVerifierKey,
  tenantStandingKey,
  OUTBOUND_GATE_KEY,
] as const

type Injected = Readonly<{
  storage: SqlStorage
  slotDomainLookup: TenantDomainLookup
  modelClock: ModelClock
  principalVerifier: PrincipalVerifier
  tenantStanding: TenantStandingSource
}>

function injected(ctx: Context): Injected {
  return {
    storage: ctx.get(storageKey) as SqlStorage,
    slotDomainLookup: ctx.get(slotDomainLookupKey) as TenantDomainLookup,
    modelClock: ctx.get(modelClockKey) as ModelClock,
    principalVerifier: ctx.get(principalVerifierKey) as PrincipalVerifier,
    tenantStanding: ctx.get(tenantStandingKey) as TenantStandingSource,
  }
}

function evidenceOf(
  config: ModelRecordsConfig['member'],
  sources: Parameters<typeof createModelEvidence>[1],
): readonly ModelCommandsEvidence[] {
  const seen = new Set<string>()
  const adapters: ModelCommandsEvidence[] = []
  for (const owner of config.owners) {
    const key = JSON.stringify(owner.evidence)
    if (seen.has(key)) continue
    seen.add(key)
    adapters.push(createModelEvidence(owner.evidence, sources))
  }
  return adapters
}

function recordsManifestDigest(): string {
  const manifest = compositeManifestDigest(storageCatalog(), SLOT_DOMAIN_PARTICIPANTS)
  if (manifest.kind === 'invalid')
    throw new Error(`model records combination is not registrable: ${manifest.diagnostic}`)
  return manifest.digest
}

function layCrossingGround(ctx: Context): void {
  const storage = ctx.get(storageKey) as SqlStorage
  const ground: Parameters<typeof layModelCrossingGround>[1] = {
    peers: unitsOf(storage).peers,
    sessionOfExecution: (tenant, execution) =>
      sessionOfExecution(
        {
          storage,
          tenantDomainLookup: ctx.get(tenantDomainLookupKey, false) ?? undefined,
          sessionDomains: ctx.get(sessionDomainLookupKey, false) ?? undefined,
        },
        tenant,
        execution,
      ),
  }
  ctx.effect(() => layModelCrossingGround(ctx, ground), 'model-records.crossing')
}

/** `adopt` is the assembly's evidence that no other process holds a call this run has no record of. */
export type ModelRecordsRowInput = Readonly<{ adopt?: ModelInitialRunAdopt }>

function installedPortOf(ctx: Context): NonNullable<ReturnType<typeof modelRecordsPortOf>> {
  const port = modelRecordsPortOf(ctx)
  if (port === undefined)
    throw new Error(
      'model-records: the modelHostAuthority entry object of this release is not installed',
    )
  return port
}

type Tokenizers = { port: ModelTokenizers | undefined }

function tokenizersIn(held: Tokenizers): Pick<TiktokenExecutor, 'acquire'> {
  return {
    acquire: (definition, signal) =>
      held.port?.acquire(definition, signal) ?? {
        failure: { kind: 'unavailable', diagnostic: 'tokenizer-provider-unavailable' },
      },
  }
}

function mountRecords(ctx: Context, config: ModelRecordsConfig, input: ModelRecordsRowInput): void {
  const toolResults = toolResultDisclosureOf(ctx)
  // Only a chat request carries tool results; a request of another kind discloses none.
  const requestDisclosure: RequestDisclosure = request =>
    request.kind === 'llm' ? toolResults(request) : null
  const port = installedPortOf(ctx)
  const manifestDigest = recordsManifestDigest()
  const given = injected(ctx)
  const pass = outboundGateOf(ctx)
  const qualification = createModelQualification({
    verifier: given.principalVerifier,
    standing: given.tenantStanding,
  })
  const live: { initial: ModelInitialExecution<unknown> | undefined } = { initial: undefined }
  const materialization = slot<ModelMaterializationEvidenceReader>()
  const receive = slot<ModelReceiveEvidenceReader>()
  const initialRun = createModelInitialRun<unknown>({
    limits: config.app.initial,
    checkOriginRead: target => port.checkOriginRead(target),
    ...(input.adopt === undefined ? {} : { adopt: input.adopt }),
  })
  const { sendStage } = config.app
  const sendCredential: { port: CredentialPort | undefined } = { port: undefined }
  const sendTokenizers: Tokenizers = { port: undefined }
  const Records = createSqlModelRecordsPlugin<unknown, undefined>({
    inject: [...INJECT],
    resolve: () => ({
      storage: given.storage,
      domains: given.slotDomainLookup,
      authority: qualification.authority,
      evidence: evidenceOf(config.member, {
        initial: () => live.initial,
        reader: materialization.read,
        receive: receive.read,
        custody: () => agentCustodyOf(ctx),
        compaction: () => compactionEvidenceOf(ctx),
        onDisk: tenant => mayLeave(pass, scopeOfTenant(tenant)),
      }),
      clock: given.modelClock,
      manifestDigest,
      sources: officialSendSources({
        profiles: sendStage.profiles,
        current: qualification.sourceCurrent,
      }),
      initialRun,
      observation: { timing: observationTiming },
    }),
    sendStage: (coordinator, activation) => {
      if (activation?.initial === null || activation === undefined)
        throw new Error('model-records: the records activation gave no first-execution record')
      const observationLimits = config.member.observation
      if (activation.observation === null || observationLimits === undefined)
        throw new Error('model-records: the records activation gave no observation pair')
      live.initial = activation.initial
      const attached = port.attach(ctx, {
        initial: activation.initial,
        observation: { ...activation.observation, recheckMs: observationLimits.checkIntervalMs },
        qualification,
      })
      if ('failure' in attached)
        throw new Error(
          `model-records: the run composition refused the attachment (${attached.failure.kind})`,
        )
      const handle = attached.ok
      ctx.effect(() => () => {
        live.initial = undefined
        handle.detach()
      })
      const Stage = createModelSendStagePlugin<unknown>({
        requestDisclosure,
        families: releaseFamilies(sendStage.preparation, tokenizersIn(sendTokenizers)),
        coordinator,
        clock: given.modelClock,
        ...(sendStage.warmFirst === undefined ? {} : { warmFirst: sendStage.warmFirst }),
        prepareAttempts: sendStage.prepareAttempts,
        materialization: { execution: qualification.authority.execution },
        network: sendStage.network,
        routes: providerRoutes(sendStage.endpoints),
        transportLimits: {
          connectTimeoutMs: sendStage.transportLimits.connectTimeoutMs,
          connectRetry: sendStage.transportLimits.connectRetry,
          maxErrorBodyBytes: sendStage.transportLimits.maxErrorBodyBytes,
          json: sendStage.transportLimits.json,
          ...(sendStage.transportLimits.streamStallTimeoutMs === undefined
            ? {}
            : { streamStallTimeoutMs: sendStage.transportLimits.streamStallTimeoutMs }),
          ...(sendStage.transportLimits.maxDecisionBytes === undefined
            ? {}
            : { maxDecisionBytes: sendStage.transportLimits.maxDecisionBytes }),
          ...(sendStage.transportLimits.maxVectorBytes === undefined
            ? {}
            : { maxVectorBytes: sendStage.transportLimits.maxVectorBytes }),
          ...(sendStage.transportLimits.maxProductBytes === undefined
            ? {}
            : { maxProductBytes: sendStage.transportLimits.maxProductBytes }),
          ...(sendStage.transportLimits.maxDownloadBytes === undefined
            ? {}
            : { maxDownloadBytes: sendStage.transportLimits.maxDownloadBytes }),
          ...(sendStage.transportLimits.carriedMediaBytes === undefined
            ? {}
            : { carriedMediaBytes: sendStage.transportLimits.carriedMediaBytes }),
          ...(sendStage.transportLimits.maxRequestBytes === undefined ||
          sendStage.transportLimits.maxRequestBytes === 'per-model'
            ? {}
            : { maxRequestBytes: sendStage.transportLimits.maxRequestBytes }),
        },
        preparation: {
          maxCitedCalls: sendStage.preparation.maxCitedCalls,
          supplierOf: credentialLayerSupplier(() => sendCredential.port),
        },
        executionChannel: () => handle.executionChannel(),
        beforeStart: ({ tenant }) => pass(scopeOfTenant(tenant)),
        handshakeWait: { ms: LIVE_OPEN_MS, now: () => given.modelClock.now() },
        installMaterialization: materialization.install,
        installReceive: receive.install,
      })
      // The child's fiber is captured here, before the stage constructs, so the host can release it.
      const plugin: Plugin.Object = {
        name: 'model-send-stage',
        inject: [...Stage.inject, modelTokenizersKey],
        apply(child: Context) {
          handle.captureSendChild(child.fiber as Fiber)
          const port: CredentialPort | undefined = child.modelCredential
          sendCredential.port = port
          const tokenizers = child.get(modelTokenizersKey)
          sendTokenizers.port = tokenizers
          child.effect(() => () => {
            if (sendCredential.port === port) sendCredential.port = undefined
            if (sendTokenizers.port === tokenizers) sendTokenizers.port = undefined
          })
          new Stage(child)
        },
      }
      return { plugin, config: undefined }
    },
  })
  new Records(ctx, config.member)
  const current = currentForReader(new WeakMap(), ctx)
  const qualifyRead = (access: Parameters<typeof qualification.qualifyRead>[0]) =>
    qualification.qualifyRead(access, current)
  mountSlotReads(ctx, {
    storage: given.storage,
    domains: given.slotDomainLookup,
    authority: qualification.authority,
    qualify: qualifyRead,
    diagnostics: config.diagnostics,
    verifier: given.principalVerifier,
  })
}

type SlotMount = Omit<Parameters<typeof mountReads>[1], 'slotReads' | 'dispatches' | 'inspect'> &
  Readonly<{ verifier: PrincipalVerifier }>

/** The records of this slot answer the other workers; theirs answer here. */
function mountSlotReads(ctx: Context, given: SlotMount): void {
  const held: { reads: SlotReads<string> | undefined } = { reads: undefined }
  const reads = () => {
    const commands = ctx.get(modelCommandsKey, false) as ModelCommands<unknown> | undefined
    return commands === undefined ? undefined : qualifyingReads(commands, given.qualify)
  }
  const local = mountReads(ctx, {
    ...given,
    slotReads: () => held.reads,
    dispatches: async input => reads()?.dispatches(input) ?? { failure: COMMANDS_AWAY },
    inspect: async ({ principal, tenant, reference }) => {
      const resolved = resolveModelInvocationRef(reference, tenant)
      if ('failure' in resolved) return { failure: unreadable(resolved.failure) }
      return (await reads()?.recall({ principal, ...resolved.ok })) ?? { failure: COMMANDS_AWAY }
    },
  })
  ctx.effect(() => layModelSlotReads(ctx, () => held.reads), 'model-records.slot-reads-port')
  ctx.inject([localityKey], function modelRecordsSlotReads(child) {
    const locality = child.get(localityKey) as Locality
    child.effect(() => {
      const reads = createSlotReads({
        locality,
        topic: MODEL_SLOT_READS_TOPIC,
        verifier: () => given.verifier,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops: modelSlotOps(local, () => locality.selfSlot()),
      })
      held.reads = reads
      return () => {
        if (held.reads === reads) held.reads = undefined
        reads.withdraw()
      }
    }, 'model-records.slot-reads')
  })
}

// The same answer the Model runtime gives a reference it cannot read.
function unreadable(failure: ModelReferenceFailure): ModelFailure {
  return failure.kind === 'malformed'
    ? { kind: 'invalid', field: 'reference', reason: 'reference-' + failure.rejection.reason }
    : { kind: 'denied', action: 'tenant' }
}

const COMMANDS_AWAY = Object.freeze({
  kind: 'unavailable',
  dependency: 'modelCommands',
  diagnostic: 'not-provided',
} as const)

const recordsPlugin = (input: ModelRecordsRowInput): Plugin.Object => ({
  name: 'model-records',
  inject: [...INJECT],
  Config: modelRecordsConfig,
  apply(ctx: Context, config: ModelRecordsConfig) {
    layCrossingGround(ctx)
    mountRecords(ctx, config, input)
  },
})

export const createModelRecordsRow = (input: ModelRecordsRowInput = {}) =>
  defineRow({
    row: 'model-records',
    implementation: 'real',
    swap: 'rerun',
    manifest: {
      provides: [
        modelCommandsKey,
        modelSendBoundaryKey,
        modelDiagnosticsKey,
        modelDispatchFactsKey,
      ],
      injects: [...INJECT],
      sameProviderGroup: 'model-records',
    },
    lifecycle: { kind: 'none' },
    plugin: recordsPlugin(input),
  })

export const modelRecordsRow = createModelRecordsRow()
