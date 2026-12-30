import { BROWSER_DECISIONS_CONSUMER } from '@omne-harness/browser-decisions'
import { officialModelConsumers } from '../official-declared.ts'
import { officialPluginRows } from '../official-rows.ts'
import { TRANSCRIPTION_CONSUMER } from '@omne-harness/media-engine-transcribe'
import { MODELS_ASKER_CONSUMER, MODELS_CONSUMER } from '@omne-harness/model-tools'
import { z } from 'zod'
import { pathsOf, type ServerLocations } from './locations.ts'
import {
  isSecretName,
  type ExternalRowSetting,
  type ModelRequestSettings,
  type ServerSettings,
  type StorageLimits,
} from './settings.ts'
import { DEFAULT_COMPACTION_BINDING } from '../assembly/compaction-provider.ts'
import { HANDOFF, MAX_LOOP_CALLS } from '../assembly/run-length.ts'
import { SEARCH_RANKING } from '../entry/search-ranking.ts'
import { mediaConfig, publishMaxBytesOf } from '../rows/media/config.ts'

export const DEFAULT_READINESS_TIMEOUT_MS = 60_000
export const DEFAULT_SHUTDOWN_DEADLINE_MS = 10_000
export const DEFAULT_DRAIN_DEADLINE_MS = 120_000
export const DEFAULT_ROOT_DISPOSAL_DEADLINE_MS = 10_000
export const DEFAULT_DEPENDENCY_DEADLINE_MS = 30_000

const MEDIA_BYTES_OVER_HOME_UPLINK = 8_000_000
const STREAM_STALL_MS = 300_000

export const MODEL_TRANSPORT_LIMITS = {
  connectTimeoutMs: 10_000,
  connectRetry: { backoffMs: [500, 1000] },
  maxDecisionBytes: 524_288,
  maxProductBytes: 20_971_520,
  maxDownloadBytes: 268_435_456,
  maxRequestBytes: 'per-model',
  carriedMediaBytes: MEDIA_BYTES_OVER_HOME_UPLINK,
  streamStallTimeoutMs: STREAM_STALL_MS,
  maxErrorBodyBytes: 65_536,
  json: {
    maxBytes: 1_048_576,
    maxDepth: 64,
    maxItems: 4096,
    maxMembers: 1024,
    maxStringLength: 1_048_576,
    maxNumberLength: 64,
  },
}

export const WORKER_RESTART_LIMIT = { max: 5, stableMs: 10_000 } as const

export const WORKER_HEARTBEAT = { everyMs: 1_000, unanswered: 30 } as const

export const UNIT_PAUSE = { after: 3 } as const
/** How long a request waits at the front door for the worker of its unit to come back, and how often it looks. */
export const UNIT_RETURN = { everyMs: 200, withinMs: 30_000 } as const
export const SLOT_SPAWN_AT_BUSY = 2
export const UNIT_LEAVE_MS = 1_000
export const STORAGE_RESTART_LIMIT = { max: 3, stableMs: 60_000 } as const

export const WORKER_COUNT_RULE = {
  spareCores: 2,
  coresPerWorker: 2,
  memoryShare: 1 / 4,
  reservedBytes: 1024 ** 3,
  bytesPerWorker: 1.45 * 1024 ** 3,
  max: 64,
} as const

export const LOCAL_HISTORY_KINDS = [
  'message.user',
  'message.assistant',
  'message.tool',
  'message.system_reminder',
  'message.delivered',
  'run.started',
  'run.terminal',
  'session.command-recorded',
  'session.frozen',
  'session.adoption-noted',
  'session.opened',
  'session.handoff-limit-reached',
] as const

export const LOCAL_CLIENT_HISTORY_KINDS = [
  ...LOCAL_HISTORY_KINDS,
  'call.bound',
  'run.call-recorded',
  'intake.routed',
  'session.workspace-changed',
  'session.compaction-ended',
  'message.compaction',
] as const

const SESSION_CONTEXT = {
  scopeIndexEntries: 4096,
  pageBytes: 65_536,
  thread: { recentSessions: 8, backgroundCalls: 10, charactersOfEach: 80 },
} as const

export const LOCAL_HISTORY_SEARCH = {
  policy: {
    query: {
      maxGramsPerLiteral: 16,
      maxAlternatives: 32,
      maxLiterals: 8,
      maxLiteralLength: 256,
      maxPatternLength: 512,
      maxProgramSize: 8192,
      maxScopeSessions: 64,
      closest: {
        ranking: { ...SEARCH_RANKING, usualLength: 1500 },
        judged: 100,
        rowsOfTheRarest: 60_000,
        measuredRows: 4000,
        longTextBytes: 10_000,
        pieces: { own: 48, elsewhere: 96 },
        joining: 10,
      },
    },
    search: {
      candidateBatch: 256,
      timeBudgetMs: 1500,
      maxCandidates: 20_000,
      scanBytes: 64 * 1024 * 1024,
      tailPageBytes: 1024 * 1024,
      maxFrozen: 64,
    },
    languages: { share: 0.04, sessions: 2 },
    maxPageSize: 100,
    maxConcurrent: 2,
    maxQueued: 8,
  },
  follow: {
    pageBytes: 512 * 1024,
    maxSteps: 32,
    settleMs: 1000,
    compactPages: 16,
    restRatio: 1,
  },
}

/** Finding by meaning, for whoever turns it on: the model, and how little of the machine it may take. */
export const LOCAL_HISTORY_MEANING = {
  model: {
    name: 'blink-multilingual-64M-int8-6221f95907',
    from: 'https://huggingface.co/minishlab/blink-multilingual-64M-int8/resolve/6221f95907a4522e78e9e7663ec65bf86edcffa7/',
    files: [
      {
        name: 'model.safetensors',
        bytes: 64_000_088,
        sha256: '728507cfe6788644c6186c18d883c3804468cd14fa317d938a596c12b34df88d',
      },
      {
        name: 'tokenizer.json',
        bytes: 11_647_800,
        sha256: 'ef35c27d219591f17dede1e0c14f4c5b9ccf5240faad4b1bb24bcbf51470b97d',
      },
    ],
  },
  pieces: { characters: 1000, most: 60 },
  pace: { stretchMs: 40, restTimes: 3 },
  answerWithinMs: 1500,
  idleMs: 30_000,
  settleMs: 5000,
  retryMs: 600_000,
}

export const LOCAL_DIAGNOSTICS_KINDS = [
  'run.started',
  'run.attempt-started',
  'run.attempt-released',
  'run.attempt-exited',
  'control.requested',
  'control.progress',
  'run.terminal',
  'call.bound',
  'call.execution-fact',
  'message.user',
  'message.assistant',
  'message.tool',
  'message.tool_internal',
  'message.system_reminder',
  'message.compaction',
  'session.opened',
] as const

export const LOCAL_DIAGNOSTICS_LIMITS = { maxRuns: 32, maxCallsPerRun: 64 } as const

const ADOPTION = {
  owner: '@omne-harness/harness-server',
  name: 'local-single-user',
  revision: '1',
  digest: '0'.repeat(64),
} as const

const PROFILES = {
  retryPolicy: { ...ADOPTION, name: 'local-single-user/retry' },
  compactionTriggerPercent: '40',
  updatedAt: '2026-11-02T00:00:00Z',
} as const

export const THREAD_IDLE_MS = 30_000

const historyIndexOf = (root: string) => ({ root, idleMs: THREAD_IDLE_MS })

export const LOCAL_TOKENIZERS = {
  workers: 2,
  maxLeases: 256,
  maxQueuedJobs: 256,
  maxQueuedBytes: 32 * 1024 * 1024,
  maxInputBytes: 8 * 1024 * 1024,
  maxLeaseQueuedJobs: 4,
  maxCacheBytes: 16 * 1024 * 1024,
  maxCacheEntries: 65_536,
  maxLeaseCacheBytes: 256 * 1024,
  maxLeaseCacheEntries: 8_192,
  maxPieceBytes: 4_096,
  jobTimeoutMs: 10_000,
  maxWorkerOldSpaceMb: 768,
  maxReplacementsPerMinute: 2,
  cancellationGraceMs: 1_000,
  idleMs: THREAD_IDLE_MS,
} as const

const FAMILY = {
  limits: {
    toolArguments: {
      maxDepth: 32,
      maxItems: 1_024,
      maxMembers: 256,
      maxNumberLength: 64,
    },
  },
  margin: { percent: '10', source: ADOPTION },
} as const

const PREPARATION = {
  // A reply that carries reasoning state cites the call that produced it, and a request cites
  // every such reply it carries; the bound guards one preparation against an unbounded read.
  maxCitedCalls: 1_024,
  generationDeadlineMs: 900_000,
  generationSendWithinMs: 900_000,
  openai: FAMILY,
  anthropic: FAMILY,
  qwen: FAMILY,
  kimi: FAMILY,
  deepseek: FAMILY,
  glm: FAMILY,
  minimax: FAMILY,
  xiaomi: FAMILY,
  google: FAMILY,
  xai: FAMILY,
} as const

export const LOCAL_WRITE_SET_LINGER_MS = 1000

export const LOCAL_CONCURRENT_MODEL_CALLS = 20
export const LIVE_OPEN_MS = 15_000

const STORAGE_LOCK_WAIT_MS = 5000
export const STORAGE_WRITER_MIN_STAY_MS = 60_000
const STORAGE_WORKERS = 32
const OWNER_WRITER_THREADS = 8
const MAX_OWNER_WRITERS = 256
const TOOL_CONCURRENCY = 8
const MAX_OPERATION_RESPONSE_BYTES = 1_048_576
export const LOCAL_READ_WAIT_MS = 2 * STORAGE_LOCK_WAIT_MS
export const LOCAL_MAX_RESPONSE_BYTES = 1_048_576

const TOOL_ORPHAN_GRACE_MS = 60_000

const SEND_AGAIN = {
  maxAttempts: 8,
  maxElapsedMs: 600_000,
  delaysMs: [1_000, 5_000, 15_000, 30_000, 60_000, 120_000],
  jitter: 0.5,
} as const

const MODEL_HOST = {
  host: {
    concurrencyLimit: LOCAL_CONCURRENT_MODEL_CALLS,
    scanBatchSize: 10,
    delaysMs: [1000, 5000, 30_000],
  },
  runtime: {
    outputBatchBytes: 16_384,
    outputBatchDelayMs: 100,
    observerBufferBytes: 65_536,
    observerCheckIntervalMs: 25,
    readIdleMs: 1000,
    resultPageTargetBytes: 4096,
    keepAlive: { marginMs: 120_000, spareMs: 15_000, most: 19 },
  },
  retry: {
    adoption: PROFILES.retryPolicy,
    policy: SEND_AGAIN,
    replayResend: { max: 1 },
    sizeResend: { max: 4 },
  },
  results: {
    maxConcurrentCalls: LOCAL_CONCURRENT_MODEL_CALLS,
    maxRedeliveries: 2,
    maxCleanupSteps: 8,
    maxPendingAccountsPerTenant: LOCAL_CONCURRENT_MODEL_CALLS,
    costLookupAfterMs: [0, 30_000, 120_000, 600_000, 3_600_000, 21_600_000, 86_400_000],
    delaysMs: [1000, 5000, 30_000],
  },
  live: {
    capacity: 256,
    deadlines: { openMs: LIVE_OPEN_MS, closeMs: 10_000, drainMs: 30_000, redeliverMs: 1000 },
  },
} as const

const MAX_COMMAND_BYTES = 1_048_576

function modelRecords(combinationVersion: string, requests: ModelRequestSettings = {}) {
  return {
    owners: [
      {
        consumerOwner: '@omne-harness/agent',
        evidence: { ...ADOPTION, name: 'local-single-user/agent-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/context-compaction',
        evidence: { ...ADOPTION, name: 'local-single-user/compaction-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      ...officialModelConsumers().map(({ owner, evidence }) => ({
        consumerOwner: owner,
        evidence: { ...ADOPTION, name: `local-single-user/${evidence}` },
        work: { kind: 'exempt' },
      })),
      {
        consumerOwner: MODELS_CONSUMER,
        evidence: { ...ADOPTION, name: 'local-single-user/model-tools-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: MODELS_ASKER_CONSUMER,
        evidence: { ...ADOPTION, name: 'local-single-user/models-asker-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: BROWSER_DECISIONS_CONSUMER,
        evidence: { ...ADOPTION, name: 'local-single-user/browser-decisions-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: TRANSCRIPTION_CONSUMER,
        evidence: { ...ADOPTION, name: 'local-single-user/transcription-consumer-evidence' },
        work: { kind: 'exempt' },
      },
    ],
    limits: {
      scanPageCalls: 100,
      resultPageParts: 16,
      resultPageTargetBytes: MODEL_HOST.runtime.resultPageTargetBytes,
      readIdleMs: MODEL_HOST.runtime.readIdleMs,
      unacknowledgedResults: LOCAL_CONCURRENT_MODEL_CALLS,
      sends: SEND_AGAIN.maxAttempts,
    },
    requestChunkBytes: MAX_COMMAND_BYTES / 4,
    combinationVersion,
    send: { mirrorBytes: 4_194_304 },
    diagnostics: {
      diagnosticsRead: 'tenant-self',
      retention: { ...ADOPTION, name: 'local-single-user/model-diagnostics-retention' },
    },
    // A call keeps its publication until its result body is released; when all are taken, a settled
    // call nobody watches gives way, and with none to give way a new call goes without a live stream.
    observation: {
      maxSnapshotBytes: 4_194_304,
      maxDeltaBytes: 1_048_576,
      maxQueuedFrames: 256,
      maxQueuedBytes: 8_388_608,
      maxObserversPerTenant: 16,
      maxObservers: 64,
      maxPendingSourceOperations: 16,
      maxRetainedCalls: 2 * LOCAL_CONCURRENT_MODEL_CALLS,
      maxRetainedBytes: 33_554_432,
      maxTotalBytes: 67_108_864,
      maxQueueResidenceMs: 30_000,
      checkIntervalMs: 1000,
    },
    initial: { maxBindings: 4 },
    sendStage: {
      warmFirst: { waitMs: 5000 },
      profiles: {
        retryPolicy: PROFILES.retryPolicy,
        compactionTriggerPercent: PROFILES.compactionTriggerPercent,
      },
      preparation: PREPARATION,
      network: { maxConnections: LOCAL_CONCURRENT_MODEL_CALLS, idleConnectionTimeoutMs: 60_000 },
      endpoints: {},
      transportLimits: {
        ...MODEL_TRANSPORT_LIMITS,
        maxRequestBytes: requests.maxBytes ?? MODEL_TRANSPORT_LIMITS.maxRequestBytes,
        carriedMediaBytes: requests.carriedMediaBytes ?? MEDIA_BYTES_OVER_HOME_UPLINK,
      },
    },
  }
}

function storage(storageRoot: string, shutdownDeadlineMs: number, limits: StorageLimits = {}) {
  const workers = limits.maxWorkers ?? STORAGE_WORKERS
  const reservedWriterSlots = limits.reservedWriterSlots ?? 4
  const maxReadWorkersPerDomain = limits.maxReadWorkersPerDomain ?? 2
  const kept = reservedWriterSlots + maxReadWorkersPerDomain
  const shares =
    reservedWriterSlots >= 2 &&
    workers >= OWNER_WRITER_THREADS + Math.max(OWNER_WRITER_THREADS, kept)
  return {
    storageRoot,
    admissionQueueLimit: 64,
    admissionPerShare: limits.admissionPerShare ?? 8,
    globalAdmissionLimit: 256,
    admissionWaitMs: STORAGE_LOCK_WAIT_MS,
    lockWaitMs: STORAGE_LOCK_WAIT_MS,
    maxCommandsPerCommit: 16,
    maxCommandBytes: MAX_COMMAND_BYTES,
    maxRequestBytes: 4_194_304,
    globalInFlightWriteBytes: 67_108_864,
    maxResponseBytes: LOCAL_MAX_RESPONSE_BYTES,
    maxOperationResponseBytes: MAX_OPERATION_RESPONSE_BYTES,
    globalWriteResponseBytes: Math.max(33_554_432, 4 * workers * MAX_OPERATION_RESPONSE_BYTES),
    maxDiagnosticBytes: 4096,
    maxWorkers: workers,
    reservedWriterSlots,
    maxReadWorkersPerDomain,
    readQueuePerDomain: Math.max(32, 8 * workers),
    readQueuePerShare: limits.readQueuePerShare ?? 4,
    readQueueGlobal: Math.max(256, 32 * workers),
    readQueueTimeoutMs: LOCAL_READ_WAIT_MS,
    maxReadInputBytes: 262_144,
    maxReadResultBytes: 20_971_520,
    globalReadResultBytes: 268_435_456,
    readObservationMs: 2000,
    readerIdleMs: 30_000,
    writerIdleMs: THREAD_IDLE_MS,
    writerMinStayMs: STORAGE_WRITER_MIN_STAY_MS,
    ...(shares
      ? { ownerWriterThreads: OWNER_WRITER_THREADS, maxOwnerWriters: MAX_OWNER_WRITERS }
      : {}),
    slotWaitMs: Math.max(STORAGE_LOCK_WAIT_MS, 2 * STORAGE_WRITER_MIN_STAY_MS),
    queryQueuePerDomain: 16,
    queryQueueGlobal: 64,
    controlQueuePerDomain: 8,
    controlQueueGlobal: 32,
    writesPerControlTurn: 4,
    groupMaxOperations: 8,
    groupCollectMs: 1,
    groupMaxInputBytes: 4_194_304,
    groupMaxResponseReservationBytes: 8_388_608,
    groupMaxExecutionSliceMs: 5,
    writeSetLingerMs: LOCAL_WRITE_SET_LINGER_MS,
    walAutocheckpointPages: 1000,
    journalSizeLimitBytes: 67_108_864,
    checkpointIntervalMs: 5000,
    checkpointWalBytes: 16_777_216,
    walReadPauseBytes: 67_108_864,
    walWriteStopBytes: 134_217_728,
    closeDeadlineMs: storageCloseDeadlineMs(shutdownDeadlineMs),
  }
}

export function storageCloseDeadlineMs(shutdownDeadlineMs: number): number {
  return shutdownDeadlineMs - Math.min(1000, Math.floor(shutdownDeadlineMs / 2))
}

const POWERSHELL_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'] as const

export const WINDOWS_POWERSHELL_PRELUDE = [
  '$omneUtf8 = New-Object System.Text.UTF8Encoding $false',
  '[Console]::InputEncoding = $omneUtf8',
  '[Console]::OutputEncoding = $omneUtf8',
  '$OutputEncoding = $omneUtf8',
  "$PSDefaultParameterValues['Get-Content:Encoding'] = 'UTF8'",
  "$PSDefaultParameterValues['Select-String:Encoding'] = 'UTF8'",
  'Remove-Variable omneUtf8',
  '',
].join('; ')

const WINDOWS_POWERSHELL_ARGS = [
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-Command',
  WINDOWS_POWERSHELL_PRELUDE,
] as const

export function shellArguments(platform: NodeJS.Platform, executable: string): readonly string[] {
  const name = pathsOf(platform)
    .basename(executable)
    .toLowerCase()
    .replace(/\.exe$/, '')
  if (name !== 'powershell' && name !== 'pwsh') return ['-c']
  return platform === 'win32' ? WINDOWS_POWERSHELL_ARGS : POWERSHELL_ARGS
}

const NOBODY_AT_GIT = { GIT_PAGER: 'cat', GIT_EDITOR: 'true', GIT_TERMINAL_PROMPT: '0' } as const

export function shellEnvironment(
  platform: NodeJS.Platform,
  saved: Readonly<Record<string, string>>,
  hostFilesDir: string,
): Record<string, string> {
  const kept = Object.fromEntries(Object.entries(saved).filter(([name]) => !isSecretName(name)))
  if (platform !== 'win32')
    return {
      PAGER: 'cat',
      ...NOBODY_AT_GIT,
      PATH: '/usr/bin:/bin',
      ...kept,
      TMPDIR: hostFilesDir,
    }
  const systemRoot = kept['SystemRoot'] ?? 'C:\\Windows'
  return {
    ...NOBODY_AT_GIT,
    SystemRoot: systemRoot,
    WINDIR: systemRoot,
    ...kept,
    TEMP: hostFilesDir,
    TMP: hostFilesDir,
  }
}

export const LOCAL_TOOL_RESULT_BYTES = 1_048_576
export const LOCAL_IMAGE_BUDGET = Object.freeze({
  imageMaxWidth: 16384,
  imageMaxHeight: 16384,
  imageMaxDecodedBytes: 128 * 1024 * 1024,
  imageConcurrency: 2,
})
export const LOCAL_OPEN_LIMITS = Object.freeze({
  openMaxBytes: 20 * 1024 * 1024,
  openVideoMaxBytes: 256 * 1024 * 1024,
  ...LOCAL_IMAGE_BUDGET,
})
export const LOCAL_SCREEN_LIMITS = Object.freeze({
  captureMaxLongSide: 2048,
  ...LOCAL_IMAGE_BUDGET,
})

export const LOCAL_PROGRAM_LIMITS = Object.freeze({
  computeMs: 30_000,
  memoryBytes: 64 * 1024 * 1024,
  outputBytes: 512 * 1024,
  calls: 200,
  callsInFlight: 8,
  sourceBytes: 65_536,
})

function toolRecords(combinationVersion: string, decoder: VideoDecoder | null) {
  return {
    combinationVersion,
    ...(decoder === null ? {} : { video: decoder }),
    configuration: {
      authorBufferBytes: 65_536,
      authorBufferItems: 256,
      authorWaitHistoryBytes: 65_536,
      authorWaitHistoryItems: 32,
      processBatchBytes: 65_536,
      processBatchDelayMs: 0,
      observerBufferBytes: 262_144,
      resultPageBytes: 65_536,
      reconciliationDelayMs: 1000,
      ledgerCommitAttempts: 16,
      queueCapacity: 64,
      driverRetryDelayMs: 50,
      driverStepsPerRun: 32,
      offloading: {
        maxInlineUtf8Bytes: 65_536,
        maxRetentionMs: 86_400_000,
        maxBodyBytes: 16_777_216,
        previewUtf8Bytes: 1_024,
        maxPageBytes: 65_536,
        permitMs: 30_000,
        clockSkewMs: 1_000,
        orphanGraceMs: TOOL_ORPHAN_GRACE_MS,
        maxWriterMetadataBytes: 1_048_576,
        jsonDocument: {
          maxBytes: 1_048_576,
          maxDepth: 64,
          maxItems: 65_536,
          maxMembers: 65_536,
          maxStringLength: 1_048_576,
          maxNumberLength: 64,
        },
        jsonRecord: {
          maxBytes: 65_536,
          maxDepth: 32,
          maxItems: 4096,
          maxMembers: 4096,
          maxStringLength: 65_536,
          maxNumberLength: 64,
        },
      },
    },
    capacity: STORAGE_WORKERS * TOOL_CONCURRENCY,
    observersPerCall: 4,
    observerQueueFrames: 16,
    observerResidenceMs: 5000,
  }
}

const AGENT_HOST = {
  compactionProvider: DEFAULT_COMPACTION_BINDING,
  observerBufferBytes: 65_536,
  reconciliationDelaysMs: [1000, 1000, 1000, 2000, 2000, 5000, 5000, 10_000, 30_000],
  reconciliationBatchLimit: 8,
  denialBackoffMs: 1000,
  brokenReplyDelaysMs: [1000, 5000, 15_000, 60_000],
  toolConcurrency: TOOL_CONCURRENCY,
  loopGuardPolicy: { ...ADOPTION, name: 'local-single-user/loop-guard' },
  instanceIdleMs: 60_000,
  haltLimit: 3,
  maxLoopCalls: MAX_LOOP_CALLS,
} as const

const LOCAL_NODE = 'local'

const SESSION_POLICY = {
  advance: {
    retryDelaysMs: [20, 40, 80, 160, 160, 160, 160, 160, 320, 640, 1280, 2500, 5000, 30_000],
  },
}

const DISPATCH_POLICY = { maxOpen: 8, reconcileIntervalMs: 2_000 }

const CANVAS_POLICY = {
  sheet: { width: 6400, height: 4000, grid: 8 },
  limits: { placed: 200, away: 500, batch: 50 },
  size: { min: { width: 120, height: 64 }, max: { width: 900, height: 900 } },
  footprint: { width: 160, height: 80 },
  admitTimeoutMs: 5_000,
}

/** A person gets every notification on the application's own surfaces, an entrusted agent as an input of its session. */
const NOTIFICATION_POLICY = {
  bodyLength: 16_384,
  causalDepth: 3,
  pageLimit: 100,
  listLimit: 10,
  retry: { maxAttempts: 5, backoffMs: [1_000, 5_000, 30_000, 120_000] },
  deliverTimeoutMs: 10_000,
  beat: { defaultMinutes: 60, minMinutes: 5, maxMinutes: 1_440 },
  retryIntervalMs: 60_000,
  recipients: {
    person: { channel: 'in-app', minLevel: 'weak' },
    agent: { channel: 'session-input', minLevel: 'weak' },
  },
}

const DRB = { kindTimeoutMs: 10_000 }

/** Two strong units into one session lie at least this far apart; what comes in between goes in one unit. */
const NOTIFICATION_SESSION = { minIntervalMs: 600_000 }

const TELEMETRY_BUDGETS = {
  maxRecordBytes: 16_384,
  maxQueueItems: 1024,
  maxQueueBytes: 4_194_304,
  maxOpenSegments: 256,
  maxLogTextLength: 4096,
  summaryIntervalMs: 10_000,
  maxSegmentLifetimeMs: 3_600_000,
} as const

const releaseSchema = z.object({
  officialPlugins: z.boolean().optional(),
  rows: z.array(z.object({ id: z.string(), config: z.record(z.string(), z.unknown()).optional() })),
})

type ReleaseRows = ReadonlyMap<string, Readonly<Record<string, unknown>>>

function releaseRows(distribution: unknown): ReleaseRows {
  const parsed = releaseSchema.safeParse(distribution)
  if (!parsed.success) return new Map()
  return new Map(parsed.data.rows.map(row => [row.id, row.config ?? {}]))
}

export class LocalProfileError extends Error {}

function combinationVersionOf(rows: ReleaseRows): string {
  const version = rows.get('session-handoff')?.['combinationVersion']
  if (typeof version !== 'string' || version === '') {
    throw new LocalProfileError(
      'the distribution gives no combinationVersion on the session-handoff row',
    )
  }
  return version
}

export type LocalOperatorInput = Readonly<{
  distribution: unknown
  locations: Pick<
    ServerLocations,
    | 'vaultFile'
    | 'storageRoot'
    | 'hostFilesDir'
    | 'assetsRoot'
    | 'historyIndexRoot'
    | 'historyMeaningModels'
    | 'mediaRoot'
    | 'pluginFloorDir'
  > &
    Partial<Pick<ServerLocations, 'stateDir' | 'settingsFile'>>
  settings: ServerSettings
  shutdownDeadlineMs: number
  platform: NodeJS.Platform
  video?: Readonly<{ ffmpeg: string; ffprobe: string }> | null
}>

type VideoDecoder = Readonly<{ ffmpeg: string; ffprobe: string; budget: typeof VIDEO_BUDGET }>

const VIDEO_BUDGET = {
  maxConcurrent: 2,
  maxVideoBytes: 268_435_456,
  maxFrames: 512,
  maxFrameEdge: 2048,
  maxAudioSeconds: 1200,
  timeoutMs: 120_000,
}

export type ReplaceOperation = Readonly<{
  kind: 'replace'
  id: string
  config: Readonly<Record<string, unknown>>
}>

export type OperatorLayer = Readonly<{ ops: readonly ReplaceOperation[] }>

export type InsertOperation = Readonly<{ kind: 'insert'; after: string; row: ExternalRowSetting }>

export type LocalLayer = Readonly<{ ops: readonly (ReplaceOperation | InsertOperation)[] }>

export function externalRowInserts(
  distribution: unknown,
  rows: readonly ExternalRowSetting[] = [],
): readonly InsertOperation[] {
  if (rows.length === 0) return []
  const official = releaseSchema.safeParse(distribution).data?.officialPlugins === true
  const last =
    (official ? officialPluginRows.at(-1)?.id : undefined) ??
    [...releaseRows(distribution).keys()].at(-1)
  if (last === undefined)
    throw new LocalProfileError('the distribution has no row to place the external rows after')
  return rows.map((row, index) => ({ kind: 'insert', after: rows[index - 1]?.id ?? last, row }))
}

const LOCAL_TOOL_CONSTRUCTION = Object.freeze({
  Files: { resultMaxBytes: LOCAL_TOOL_RESULT_BYTES, ...LOCAL_OPEN_LIMITS },
  Tools: { resultMaxBytes: 65_536, outputModalities: ['text'] },
  TodoItems: { resultMaxBytes: 1_048_576 },
  BkgToolCalls: { resultMaxBytes: 65_536 },
  Ask: { resultMaxBytes: 1_048_576 },
  Web: { resultMaxBytes: LOCAL_TOOL_RESULT_BYTES, maxSearchResults: 10 },
  Skills: { resultMaxBytes: LOCAL_TOOL_RESULT_BYTES },
  Calendar: { resultMaxBytes: 65_536 },
  Schedules: { resultMaxBytes: 65_536 },
  Jobs: { resultMaxBytes: 65_536 },
  Notifications: { resultMaxBytes: 65_536 },
  DRB: { resultMaxBytes: 65_536 },
  Canvas: { resultMaxBytes: 65_536 },
  AppView: { resultMaxBytes: 65_536, ...LOCAL_IMAGE_BUDGET },
  Sessions: { resultMaxBytes: 131_072 },
  Agents: { resultMaxBytes: 1_048_576 },
  DynamicWorkflow: { resultMaxBytes: 1_048_576 },
  Models: { resultMaxBytes: 131_072 },
  Usage: { resultMaxBytes: 131_072 },
  SwitchWorkspace: { resultMaxBytes: 65_536 },
  Workspace: { resultMaxBytes: 65_536 },
  IsolatedCopies: { resultMaxBytes: 65_536 },
  Loops: { resultMaxBytes: 65_536 },
  OmneExtensions: { resultMaxBytes: 131_072 },
  OmneExtensionPoints: { resultMaxBytes: 131_072 },
  Browser: { resultMaxBytes: 65_536, ...LOCAL_SCREEN_LIMITS },
  Computer: {
    resultMaxBytes: 65_536,
    captureMaxLongSide: LOCAL_SCREEN_LIMITS.captureMaxLongSide,
  },
  Screen: { resultMaxBytes: 65_536, ...LOCAL_SCREEN_LIMITS },
  Code: { resultMaxBytes: LOCAL_TOOL_RESULT_BYTES, ...LOCAL_PROGRAM_LIMITS },
})

/** With a browser of its own the agent has no business in the browsers of the person. */
const WEB_ELSEWHERE = {
  what: { opens: 'web-addresses' },
  words: 'Web pages are read with the Browser tool here.',
} as const

const LOCAL_SENT_PARTS = { heldBytes: 64 * 1024 * 1024, keepMs: 10 * 60 * 1000 }

const LOCAL_PLUGIN_READS = { maxConcurrent: 32, perTenant: 16, perCall: 8, waitMs: 15_000 }

const LOCAL_OVERWRITTEN = { retainedBytes: 256 * 1024 * 1024, keepMs: 14 * 24 * 60 * 60 * 1000 }

const workspaceRow = (
  { storageRoot }: Pick<ServerLocations, 'storageRoot'>,
  path: ReturnType<typeof pathsOf>,
) => ({
  node: LOCAL_NODE,
  mergeDirectory: path.join(storageRoot, 'workspace-merges'),
  checkpointsDirectory: path.join(storageRoot, 'workspace-checkpoints'),
  copiesDirectory: path.join(storageRoot, 'workspace-copies'),
  sentParts: LOCAL_SENT_PARTS,
  pluginReads: LOCAL_PLUGIN_READS,
})

const executionHost = (
  stateDirectory: string,
  path: ReturnType<typeof pathsOf>,
  {
    browserHost,
    browserProxy,
    computerHelper,
    computerTenant,
  }: Pick<ServerSettings, 'browserHost' | 'browserProxy' | 'computerHelper' | 'computerTenant'>,
) => ({
  stateDirectory,
  overwritten: LOCAL_OVERWRITTEN,
  ...(browserHost === undefined
    ? {}
    : {
        browser: {
          executable: browserHost,
          ...(browserProxy === undefined ? {} : { proxy: browserProxy }),
        },
      }),
  ...(computerHelper === undefined
    ? {}
    : {
        computer: {
          helper: computerHelper,
          stopped: path.join(stateDirectory, 'computer-stopped.json'),
          ...(computerTenant === undefined ? {} : { tenant: computerTenant }),
          exclusions: browserHost === undefined ? [] : [WEB_ELSEWHERE],
        },
      }),
})

/** The largest file `Files` publishes, from the product limits of the media row of the distribution. */
function publishMaxBytesFrom(rows: ReleaseRows): number {
  const media = mediaConfig.safeParse(rows.get('media') ?? {})
  if (media.success) return publishMaxBytesOf(media.data.productMaxBytes)
  const [issue] = media.error.issues
  throw new LocalProfileError(
    `the media row of the distribution is not valid at ${issue?.path.join('.') ?? ''}: ${issue?.message ?? ''}`,
  )
}

function pluginRowsOf(
  rows: ReadonlyMap<string, unknown>,
  locations: LocalOperatorInput['locations'],
  path: ReturnType<typeof pathsOf>,
): ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> {
  const server = rows.has('plugin-server')
    ? ([['plugin-server', { floorDirectory: locations.pluginFloorDir }]] as const)
    : []
  const { stateDir, settingsFile } = locations
  if (!rows.has('plugin-access') || stateDir === undefined || settingsFile === undefined)
    return server
  const directory = path.join(stateDir, 'operator-rows')
  return [
    ...server,
    ['plugin-access', { operatorRows: { stateRoot: stateDir, settingsFile, directory } }],
  ]
}

export function localOperatorLayer(input: LocalOperatorInput): OperatorLayer {
  const rows = releaseRows(input.distribution)
  const combinationVersion = combinationVersionOf(rows)
  const { locations, settings, platform } = input
  const path = pathsOf(platform)
  const decoder =
    input.video === undefined || input.video === null
      ? null
      : { ...input.video, budget: VIDEO_BUDGET }
  const local: ReadonlyArray<readonly [string, Readonly<Record<string, unknown>>]> = [
    ['telemetry', { budgets: TELEMETRY_BUDGETS }],
    ['storage', storage(locations.storageRoot, input.shutdownDeadlineMs, settings.storage)],
    [
      'session-storage',
      {
        combinationVersion,
        directoryFile: path.join(locations.storageRoot, 'tenant-domains.json'),
        domainRule: 'organization-account/1',
        tenantBudget: rows.has('session-intake-budget'),
      },
    ],
    ['governance', {}],
    ['session-provider', { policy: SESSION_POLICY }],
    ...(rows.has('session-history-index')
      ? ([['session-history-index', historyIndexOf(locations.historyIndexRoot)]] as const)
      : []),
    ...(rows.has('session-history-meaning')
      ? ([
          [
            'session-history-meaning',
            { root: locations.historyIndexRoot, models: locations.historyMeaningModels },
          ],
        ] as const)
      : []),
    ...(rows.has('secret-custody')
      ? ([['secret-custody', { path: locations.vaultFile, keys: 'platform' }]] as const)
      : []),
    ['model-tokenizers', LOCAL_TOKENIZERS],
    ['model-profiles', PROFILES],
    ['model-request-preparation', PREPARATION],
    ['model-host', MODEL_HOST],
    ['model-records', modelRecords(combinationVersion, settings.modelRequests)],
    [
      'tool-host',
      {
        construction: {
          Shell: {
            resultMaxBytes: LOCAL_TOOL_RESULT_BYTES,
            executable: settings.shell,
            argsPrefix: shellArguments(platform, settings.shell),
            env: shellEnvironment(platform, settings.shellEnvironment, locations.hostFilesDir),
          },
          ...LOCAL_TOOL_CONSTRUCTION,
          Files: { ...LOCAL_TOOL_CONSTRUCTION.Files, publishMaxBytes: publishMaxBytesFrom(rows) },
        },
      },
    ],
    ['tool-records', toolRecords(combinationVersion, decoder)],
    [
      'tool-body-sweep',
      {
        combinationVersion,
        ledgerCommitAttempts: 16,
        orphanGraceMs: TOOL_ORPHAN_GRACE_MS,
        intervalMs: 1000,
        limit: 100,
      },
    ],
    [
      'tool-bindings',
      {
        tools: {
          attemptMs: 10_000,
          resultPageBytes: 65_536,
          replyMaxBytes: 65_536,
          contentPageBytes: 16_384,
        },
        web: {
          search: {
            timeoutMs: 15_000,
          },
          fetch: { maxRedirects: 5, timeoutMs: 30_000, maxBodyBytes: 5 * 1024 * 1024 },
        },
        sources: { resultMaxBytes: LOCAL_TOOL_RESULT_BYTES, listTimeoutMs: 5000 },
      },
    ],
    ...(rows.has('tenant-assets')
      ? ([['tenant-assets', { packageRoot: locations.assetsRoot }]] as const)
      : []),
    ...pluginRowsOf(rows, locations, path),
    ...(rows.has('media-storage-local')
      ? ([['media-storage-local', { root: locations.mediaRoot }]] as const)
      : []),
    ...(rows.has('media-converters') && decoder !== null
      ? ([['media-converters', { decoder: true }]] as const)
      : []),
    ...(rows.has('media-engine-transcribe') && decoder !== null
      ? ([['media-engine-transcribe', { video: decoder }]] as const)
      : []),
    ...(rows.has('skills') ? ([['skills', { ranking: SEARCH_RANKING }]] as const) : []),
    ...(rows.has('notification')
      ? ([['notification', { policy: NOTIFICATION_POLICY }]] as const)
      : []),
    ...(rows.has('notification-session')
      ? ([['notification-session', NOTIFICATION_SESSION]] as const)
      : []),
    ...(rows.has('dispatch') ? ([['dispatch', { policy: DISPATCH_POLICY }]] as const) : []),
    ...(rows.has('canvas') ? ([['canvas', { policy: CANVAS_POLICY }]] as const) : []),
    ...(rows.has('drb') ? ([['drb', DRB]] as const) : []),
    ...(rows.has('workspace') ? ([['workspace', workspaceRow(locations, path)]] as const) : []),
    ['execution-host', executionHost(locations.hostFilesDir, path, settings)],
    [
      'loop-extension',
      {
        commands: {
          interpreters: { node: process.execPath },
          env: shellEnvironment(platform, settings.shellEnvironment, locations.hostFilesDir),
          stateDirectory: path.join(locations.storageRoot, 'loop-extension-calls'),
          workspace: settings.workspace,
        },
      },
    ],
    ['request-context', {}],
    ['agent-context', {}],
    ['context-compaction', { handoff: HANDOFF }],
    ['agent-host', AGENT_HOST],
    ['session-ad03', { ...SESSION_CONTEXT, defaultDirectory: settings.workspace }],
    ['session-ad04', { scopeIndexEntries: 4096, pageBytes: 65_536 }],
    [
      'session-access',
      { requestJournalFile: path.join(locations.storageRoot, 'request-queue.jsonl') },
    ],
    [
      'session-diagnostics-access',
      { diagnosticsKinds: [...LOCAL_DIAGNOSTICS_KINDS], ...LOCAL_DIAGNOSTICS_LIMITS },
    ],
    [
      'server-entry',
      {
        listenPort: settings.port,
        callerTokenKeyFile: path.join(locations.storageRoot, 'caller-token.key'),
      },
    ],
  ]
  return {
    ops: local.map(([id, config]) => ({
      kind: 'replace',
      id,
      config: { ...rows.get(id), ...config },
    })),
  }
}
