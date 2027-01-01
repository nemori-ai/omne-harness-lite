import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSecretText } from '@omne-harness/settings'
import { UNPROTECTED, createSecretVault } from '@omne-harness/settings-local/secrets'
import { OFFICIAL_PLUGINS } from '../../src/official-plugins.ts'
import { providerCredentialKey, releaseProvider } from '../../src/assets/model-providers.ts'
import { CURSOR_KEY_FILE } from '../../src/entry/cursor-signing.ts'
import { COMBINATION_VERSION } from '../../src/rows/agent-journal/config.ts'
import { longestPageTurnMs } from '../../src/model/page-turn.ts'
import {
  COMPARED_FILES,
  LOCAL_OPEN_LIMITS,
  LOCAL_PROGRAM_LIMITS,
  LOCAL_IMAGE_BUDGET,
  LOCAL_SCREEN_LIMITS,
  LOCAL_TOKENIZERS,
  LOCAL_TOOL_RESULT_BYTES,
} from '../../src/local/operator-defaults.ts'
import { mediaConfig, publishMaxBytesOf } from '../../src/rows/media/config.ts'
import { providerConfig } from '../rows/storage/fixtures/tree.ts'
import { DEFAULT_COMPACTION_BINDING } from '../../src/assembly/compaction-provider.ts'
import { SEARCH_RANKING } from '../../src/entry/search-ranking.ts'
import { READINESS_TIMEOUT_MS } from '../support/readiness.ts'

export const memberDir = fileURLToPath(new URL('../..', import.meta.url))
export const serverBin = join(memberDir, 'dist', 'bin.js')
export const cliBin = join(memberDir, '..', 'cli', 'dist', 'bin.js')
export const distributionPath = join(memberDir, 'config', 'serve.distribution.json')

/** How many workers a test starts under the daemon the release ships: the fewest that go past one. */
export const TEST_WORKERS = 2

type ReleasedRow = Readonly<{ id: string; config?: unknown }>
type ReleasedAdoptions = Readonly<{ runtime: Readonly<{ modes: object }> }>

/** The release with sessions that start in the given modes. */
export function startingIn<R extends Readonly<{ rows: readonly ReleasedRow[] }>>(
  release: R,
  modes: Readonly<Record<string, string>>,
): R {
  const rows = release.rows.map(row => {
    if (row.id !== 'agent-adoptions') return row
    const config = row.config as ReleasedAdoptions
    const runtime = { ...config.runtime, modes: { ...config.runtime.modes, ...modes } }
    return { ...row, config: { ...config, runtime } }
  })
  return { ...release, rows }
}

/** A scripted model reviews no action and nobody is there to answer a card, so the sessions of a test ask for no leave. */
export const ASKING_NOBODY = { permission: 'bypass-permissions' } as const

/** What the release ships, for a server that a test starts with changes of its own. */
export const releaseAskingNobody = (): Readonly<{ rows: readonly ReleasedRow[] }> =>
  startingIn(
    JSON.parse(readFileSync(distributionPath, 'utf8')) as Parameters<typeof startingIn>[0],
    ASKING_NOBODY,
  )

/** The release beside the given path, with its worker count pinned for tests. */
export function testDistribution(beside: string, workers = TEST_WORKERS): string {
  const file = `${beside}.distribution.json`
  writeFileSync(file, JSON.stringify({ ...releaseAskingNobody(), workers }))
  return file
}

export const SHUTDOWN_DEADLINE_MS = 5000

export type Rec = { kind: string } & Record<string, unknown>

/** Records a worker child wrote, unwrapped from the daemon's `child-record` lines. */
export function workerRecords(records: readonly Rec[], slot = 1): Rec[] {
  return records.flatMap(record =>
    record.kind === 'child-record' && record['role'] === 'worker' && record['slot'] === slot
      ? [record['record'] as Rec]
      : [],
  )
}

/** The shutdown report one worker gave the daemon, embedded in the daemon's `shutdown-result`. */
export function workerShutdown(records: readonly Rec[], slot = 1): Rec | undefined {
  const shutdown = records.findLast(record => record.kind === 'shutdown-result')
  const children = shutdown?.['children'] as readonly Record<string, unknown>[] | undefined
  const child = children?.find(entry => entry['role'] === 'worker' && entry['slot'] === slot)
  return child?.['report'] as Rec | undefined
}

export { freePort } from '../support/listening.ts'

export type Scratch = Readonly<{
  base: string
  stateRoot: string
  storageRoot: string
  remove(): void
}>

export function newScratch(prefix = 'r9-'): Scratch {
  const base = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  const stateRoot = join(base, 'state')
  mkdirSync(stateRoot)
  return {
    base,
    stateRoot,
    storageRoot: join(stateRoot, 'storage'),
    remove: () => rmSync(base, { recursive: true, force: true }),
  }
}

const MODEL_TEST_ADOPTION = {
  owner: 'harness-server-test',
  name: 'model-rows',
  revision: '1',
  digest: '0'.repeat(64),
}

export const UNUSED_MODEL_ROUTE = 'https://127.0.0.1:9/api/v1/chat/completions'

export const DIAGNOSTICS_KINDS = [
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
] as const

export function modelRowsOperatorConfig(options: {
  storageRoot: string
  modelRoute?: string
  unacknowledgedResults?: number
}) {
  const readIdleMs = longestPageTurnMs(providerConfig(options.storageRoot))
  const profiles = {
    retryPolicy: { owner: 'r9', name: 'retry', revision: '1', digest: '0'.repeat(64) },
    compactionTriggerPercent: '80',
    updatedAt: '2026-11-02T00:00:00Z',
  }
  const family = {
    limits: {
      toolArguments: {
        maxDepth: 32,
        maxItems: 1_024,
        maxMembers: 256,
        maxNumberLength: 64,
      },
    },
    margin: { percent: '10', source: MODEL_TEST_ADOPTION },
  }
  const preparation = {
    maxCitedCalls: 1_024,
    generationDeadlineMs: 900_000,
    generationSendWithinMs: 900_000,
    maxVectorBytes: 393_216,
    openai: family,
    anthropic: structuredClone(family),
    qwen: structuredClone(family),
    kimi: structuredClone(family),
    deepseek: structuredClone(family),
    glm: structuredClone(family),
    minimax: structuredClone(family),
    xiaomi: structuredClone(family),
    google: structuredClone(family),
    xai: structuredClone(family),
  }
  const host = {
    host: { concurrencyLimit: 4, scanBatchSize: 10, delaysMs: [1000] },
    runtime: {
      outputBatchBytes: 16_384,
      outputBatchDelayMs: 100,
      observerBufferBytes: 65_536,
      observerCheckIntervalMs: 25,
      readIdleMs,
      resultPageTargetBytes: 4096,
    },
    retry: {
      adoption: profiles.retryPolicy,
      policy: { maxAttempts: 2, maxElapsedMs: 30_000, delaysMs: [50], jitter: 0 },
      replayResend: { max: 1 },
      sizeResend: { max: 3 },
    },
    results: {
      maxConcurrentCalls: 4,
      maxRedeliveries: 2,
      maxCleanupSteps: 8,
      delaysMs: [1000, 5000, 30000],
      maxPendingAccountsPerTenant: 4,
      costLookupAfterMs: [0, 0, 0, 0, 0],
    },
    live: {
      capacity: 64,
      deadlines: { openMs: 15_000, closeMs: 10_000, drainMs: 30_000, redeliverMs: 1000 },
    },
  }
  const records = {
    owners: [
      {
        consumerOwner: '@omne-harness/agent',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'agent-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/context-compaction',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'compaction-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/goal-decisions',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'goal-decisions-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/guardian-decisions',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'guardian-decisions-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/long-run-plugin',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'long-run-holding-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/model-tools',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'model-tools-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/model-tools/asker',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'models-asker-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/browser-decisions',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'browser-decisions-consumer-evidence' },
        work: { kind: 'exempt' },
      },
      {
        consumerOwner: '@omne-harness/media-engine-transcribe',
        evidence: { ...MODEL_TEST_ADOPTION, name: 'transcription-consumer-evidence' },
        work: { kind: 'exempt' },
      },
    ],
    limits: {
      scanPageCalls: 100,
      resultPageParts: 16,
      resultPageTargetBytes: 4096,
      readIdleMs,
      unacknowledgedResults: options.unacknowledgedResults ?? 1,
    },
    requestChunkBytes: 65536,
    combinationVersion: COMBINATION_VERSION,
    send: { mirrorBytes: 4_194_304 },
    diagnostics: {
      diagnosticsRead: 'tenant-self',
      retention: { ...MODEL_TEST_ADOPTION, name: 'model-diagnostics-retention' },
    },
    observation: {
      maxSnapshotBytes: 1_048_576,
      maxDeltaBytes: 262_144,
      maxQueuedFrames: 64,
      maxQueuedBytes: 2_097_152,
      maxObserversPerTenant: 4,
      maxObservers: 8,
      maxPendingSourceOperations: 4,
      maxRetainedCalls: 8,
      maxRetainedBytes: 4_194_304,
      maxTotalBytes: 8_388_608,
      maxQueueResidenceMs: 10_000,
      checkIntervalMs: 100,
    },
    initial: { maxBindings: 4 },
    sendStage: {
      prepareAttempts: 3,
      profiles: {
        retryPolicy: profiles.retryPolicy,
        compactionTriggerPercent: profiles.compactionTriggerPercent,
      },
      preparation,
      network: { maxConnections: 4, idleConnectionTimeoutMs: 60_000 },
      endpoints: {
        openrouter: options.modelRoute ?? UNUSED_MODEL_ROUTE,
        openai: options.modelRoute ?? UNUSED_MODEL_ROUTE,
        fal: options.modelRoute ?? UNUSED_MODEL_ROUTE,
        jina: options.modelRoute ?? UNUSED_MODEL_ROUTE,
      },
      transportLimits: {
        connectTimeoutMs: 5000,
        connectRetry: { backoffMs: [500, 1000] },
        maxErrorBodyBytes: 4096,
        maxDecisionBytes: 524_288,
        maxVectorBytes: 393_216,
        maxProductBytes: 20_971_520,
        maxRequestBytes: 10_485_760,
        json: {
          maxBytes: 1_048_576,
          maxDepth: 64,
          maxItems: 4096,
          maxMembers: 1024,
          maxStringLength: 1_048_576,
          maxNumberLength: 64,
        },
      },
    },
  }
  return {
    tokenizers: LOCAL_TOKENIZERS,
    profiles,
    preparation,
    host,
    records,
    vault: testVaultPath(options.storageRoot),
  }
}

export function testVaultPath(storageRoot: string): string {
  return join(dirname(storageRoot), 'model-vault.json')
}

export const TEST_DEPLOYMENT_KEY = 'r9-test-factory-secret'
/** The deployment key of OpenAI in a test tree: another value, so a request shows whose key it carries. */
export const TEST_OPENAI_DEPLOYMENT_KEY = 'r9-test-openai-factory-secret'
const TEST_DEPLOYMENT_KEYS: Readonly<Record<string, string>> = {
  openrouter: TEST_DEPLOYMENT_KEY,
  openai: TEST_OPENAI_DEPLOYMENT_KEY,
  fal: 'r9-test-fal-factory-secret',
  jina: 'r9-test-jina-factory-secret',
}

export function seedTestVault(path: string): string {
  if (existsSync(path)) return path
  const seed = Object.entries(TEST_DEPLOYMENT_KEYS).map(([name, key]) => {
    const provider = releaseProvider(name)
    const secret = parseSecretText(key)
    if (provider === undefined || !secret.ok) throw new Error('the test vault cannot be seeded')
    return {
      key: providerCredentialKey(provider, { layer: 'official' }, 'apiKey'),
      secret: secret.value,
      configuredAt: null,
    }
  })
  mkdirSync(dirname(path), { recursive: true })
  const created = createSecretVault({ path, keys: UNPROTECTED, seed })
  if (created.kind !== 'open') throw new Error(`the test vault: ${created.kind}`)
  created.vault.close()
  return path
}

function agentHostOperatorConfig(): Record<string, unknown> {
  const release = JSON.parse(readFileSync(distributionPath, 'utf8')) as {
    rows: { id: string; config: Record<string, unknown> }[]
  }
  const row = release.rows.find(entry => entry.id === 'agent-host')
  if (row === undefined) throw new Error('the release has no agent-host row')
  return {
    jointCommits: row.config['jointCommits'],
    coordination: row.config['coordination'],
    compactionProvider: DEFAULT_COMPACTION_BINDING,
    observerBufferBytes: 65_536,
    reconciliationDelaysMs: [0],
    reconciliationBatchLimit: 8,
    denialBackoffMs: 0,
    toolConcurrency: 8,
    loopGuardPolicy: { ...MODEL_TEST_ADOPTION, name: 'loop-guard' },
    instanceIdleMs: 60_000,
  }
}

export function hostShell(): Readonly<{ executable: string; argsPrefix: string[] }> {
  if (process.platform !== 'win32') return { executable: '/bin/sh', argsPrefix: ['-c'] }
  const systemRoot = process.env['SystemRoot'] ?? 'C:\\Windows'
  return {
    executable: join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    argsPrefix: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'],
  }
}

export function toolRowsOperatorConfig(options: { storageRoot: string; exaEndpoint?: string }) {
  const base = dirname(options.storageRoot)
  const filesRoot = join(base, 'workspace')
  const stateDirectory = join(base, 'host-files-state')
  mkdirSync(filesRoot, { recursive: true })
  mkdirSync(stateDirectory, { recursive: true })
  const shell = hostShell()
  const systemRoot = process.env['SystemRoot']
  const env =
    process.platform === 'win32' && systemRoot !== undefined
      ? { SystemRoot: systemRoot, WINDIR: systemRoot, TEMP: stateDirectory, TMP: stateDirectory }
      : { PATH: '/usr/bin:/bin', TMPDIR: stateDirectory }
  return {
    filesRoot,
    construction: {
      Shell: { resultMaxBytes: LOCAL_TOOL_RESULT_BYTES, ...shell, env },
      Files: {
        resultMaxBytes: LOCAL_TOOL_RESULT_BYTES,
        publishMaxBytes: publishMaxBytesOf(mediaConfig.parse({}).productMaxBytes),
        ...LOCAL_OPEN_LIMITS,
      },
      Tools: { resultMaxBytes: 65536, outputModalities: ['text'] },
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
      OmneExtensionPoints: { resultMaxBytes: 131_072 },
      Computer: { resultMaxBytes: 65_536, captureMaxLongSide: 2048 },
      OmneExtensions: { resultMaxBytes: 131_072 },
      Browser: { resultMaxBytes: 65_536, ...LOCAL_SCREEN_LIMITS },
      Screen: { resultMaxBytes: 65_536, ...LOCAL_SCREEN_LIMITS },
      Code: { resultMaxBytes: LOCAL_TOOL_RESULT_BYTES, ...LOCAL_PROGRAM_LIMITS },
    },
    web: {
      search: {
        timeoutMs: 5000,
      },
      fetch: { maxRedirects: 5, timeoutMs: 10_000, maxBodyBytes: 1_048_576 },
    },
    records: {
      combinationVersion: COMBINATION_VERSION,
      configuration: {
        authorBufferBytes: 65536,
        authorBufferItems: 256,
        authorWaitHistoryBytes: 65536,
        authorWaitHistoryItems: 32,
        processBatchBytes: 65536,
        processBatchDelayMs: 0,
        observerBufferBytes: 262144,
        resultPageBytes: 65536,
        reconciliationDelayMs: 50,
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
          orphanGraceMs: 60_000,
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
      capacity: 64,
      observersPerCall: 4,
      observerQueueFrames: 16,
      observerResidenceMs: 5000,
      comparedFiles: COMPARED_FILES,
    },
    host: { stateDirectory },
  }
}

/** A whole policy, as an operator gives it: the release layer carries no numbers. */
/** The registry is walked often, so a test does not wait long for a step a lost wake-up left. */
export const DISPATCH_POLICY = { maxOpen: 3, reconcileIntervalMs: 1000 }
export const GOAL_CONFIG = {
  policy: { reconcileIntervalMs: 1000 },
  decisions: { pollMs: 20, deadlineMs: 30_000 },
}

export const NOTIFICATION_POLICY = {
  bodyLength: 4096,
  causalDepth: 3,
  pageLimit: 50,
  listLimit: 5,
  retry: { maxAttempts: 3, backoffMs: [100, 1000] },
  deliverTimeoutMs: 5000,
  beat: { defaultMinutes: 60, minMinutes: 5, maxMinutes: 1440 },
  retryIntervalMs: 60_000,
  recipients: {
    person: { channel: 'in-app', minLevel: 'weak' },
    agent: { channel: 'session-input', minLevel: 'weak' },
  },
}

export const CANVAS_POLICY = {
  sheet: { width: 4800, height: 3200, grid: 8 },
  limits: { placed: 50, away: 50, batch: 20 },
  size: { min: { width: 120, height: 64 }, max: { width: 900, height: 900 } },
  footprint: { width: 160, height: 80 },
  admitTimeoutMs: 2000,
}

// Calendar sources point at a closed loopback port, so a test service never reaches the real
// authorities; a test that needs the sources serves them itself.
export const CLOSED_CALENDAR_SOURCES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    [
      'https://api.github.com',
      'https://raw.githubusercontent.com',
      'https://www8.cao.go.jp',
      'https://www.opm.gov',
      'https://www.federalregister.gov',
    ].map(origin => [origin, 'http://127.0.0.1:1']),
  ),
)

/** As the operator defaults lay it out, below the state of this test. */
export const sandboxAt = (storageRoot: string) => ({
  own: { roots: [storageRoot], shown: [], worked: [join(storageRoot, 'workspace-copies')] },
  installed: [join(dirname(storageRoot), 'assets')],
  stateDirectory: `${storageRoot}-sandbox/host`,
  cacheDirectory: `${storageRoot}-sandbox/cache`,
  connectionsDirectory: `${storageRoot}-sandbox/connections`,
  upstream: 'none',
})

export function operatorLayer(options: {
  storageRoot: string
  port: number
  shutdownDeadlineMs?: number
  modelRoute?: string
  maxJsonDepth?: number
  exaEndpoint?: string
  unacknowledgedResults?: number
}): unknown {
  const deadline = options.shutdownDeadlineMs ?? SHUTDOWN_DEADLINE_MS
  const model = modelRowsOperatorConfig(options)
  const tools = toolRowsOperatorConfig(options)
  return {
    ops: [
      {
        kind: 'replace',
        id: 'storage',
        config: providerConfig(options.storageRoot, {
          closeDeadlineMs: deadline - 1000,
          maxResponseBytes: 1_048_576,
          maxJsonDepth: options.maxJsonDepth ?? releaseMaxJsonDepth(),
        }),
      },
      {
        kind: 'replace',
        id: 'session-storage',
        config: {
          combinationVersion: COMBINATION_VERSION,
          directoryFile: join(options.storageRoot, 'tenant-domains.json'),
          domainRule: 'organization-account/1',
        },
      },
      {
        kind: 'replace',
        id: 'secret-custody',
        config: { path: seedTestVault(model.vault), keys: 'none' },
      },
      { kind: 'replace', id: 'calendar', config: { sourceTestOrigins: CLOSED_CALENDAR_SOURCES } },
      { kind: 'replace', id: 'model-tokenizers', config: model.tokenizers },
      { kind: 'replace', id: 'model-profiles', config: model.profiles },
      { kind: 'replace', id: 'model-request-preparation', config: model.preparation },
      { kind: 'replace', id: 'model-host', config: model.host },
      { kind: 'replace', id: 'model-records', config: model.records },
      { kind: 'replace', id: 'tool-host', config: { construction: tools.construction } },
      { kind: 'replace', id: 'execution-sandbox', config: sandboxAt(options.storageRoot) },
      {
        kind: 'replace',
        id: 'tool-bindings',
        config: {
          tools: {
            attemptMs: 2_000,
            resultPageBytes: 65_536,
            replyMaxBytes: 65_536,
            contentPageBytes: 4096,
          },
          web: tools.web,
          sources: { resultMaxBytes: 65_536, listTimeoutMs: 5000 },
        },
      },
      { kind: 'replace', id: 'tool-records', config: tools.records },
      {
        kind: 'replace',
        id: 'tool-body-sweep',
        config: {
          combinationVersion: tools.records.combinationVersion,
          ledgerCommitAttempts: tools.records.configuration.ledgerCommitAttempts,
          orphanGraceMs: tools.records.configuration.offloading.orphanGraceMs,
          intervalMs: 1000,
          limit: 100,
        },
      },
      { kind: 'replace', id: 'execution-host', config: tools.host },
      {
        kind: 'replace',
        id: 'tenant-assets',
        config: { packageRoot: join(dirname(options.storageRoot), 'assets') },
      },
      {
        kind: 'replace',
        id: 'session-history-index',
        config: { root: join(dirname(options.storageRoot), 'history-index') },
      },
      {
        kind: 'replace',
        id: 'session-history-meaning',
        config: {
          root: join(dirname(options.storageRoot), 'history-index'),
          models: join(dirname(options.storageRoot), 'history-meaning-models'),
        },
      },
      {
        kind: 'replace',
        id: 'media-storage-local',
        config: { root: join(dirname(options.storageRoot), 'media') },
      },
      {
        kind: 'replace',
        id: 'plugin-server',
        config: { floorDirectory: join(dirname(options.storageRoot), 'plugin-floor') },
      },
      { kind: 'replace', id: 'skills', config: { ranking: SEARCH_RANKING } },
      { kind: 'replace', id: 'notification', config: { policy: NOTIFICATION_POLICY } },
      // No least time between two strong units into a session, so no test waits on the clock.
      { kind: 'replace', id: 'notification-session', config: { minIntervalMs: 0 } },
      { kind: 'replace', id: 'dispatch', config: { policy: DISPATCH_POLICY } },
      // A release that does not list it has no such row to give a configuration.
      ...(OFFICIAL_PLUGINS['goal'] === undefined
        ? []
        : [{ kind: 'replace', id: 'goal', config: GOAL_CONFIG }]),
      { kind: 'replace', id: 'canvas', config: { policy: CANVAS_POLICY } },
      { kind: 'replace', id: 'drb', config: { kindTimeoutMs: 10_000 } },
      {
        kind: 'replace',
        id: 'workspace',
        config: {
          node: 'local',
          mergeDirectory: join(options.storageRoot, 'workspace-merges'),
          checkpointsDirectory: join(options.storageRoot, 'workspace-checkpoints'),
          copiesDirectory: join(options.storageRoot, 'workspace-copies'),
          sentParts: { heldBytes: 64 * 1024 * 1024, keepMs: 600_000 },
          pluginReads: { maxConcurrent: 32, perTenant: 16, perCall: 8, waitMs: 15_000 },
        },
      },
      {
        kind: 'replace',
        id: 'loop-extension',
        config: {
          commands: {
            interpreters: { node: process.execPath },
            env: tools.construction.Shell.env,
            stateDirectory: join(options.storageRoot, 'loop-extension-calls'),
            workspace: tools.filesRoot,
          },
        },
      },
      {
        kind: 'replace',
        id: 'request-context',
        config: {},
      },
      {
        kind: 'replace',
        id: 'agent-context',
        config: {},
      },
      {
        kind: 'replace',
        id: 'session-ad03',
        config: {
          scopeIndexEntries: 4096,
          pageBytes: 65536,
          defaultDirectory: tools.filesRoot,
          thread: { recentSessions: 8, backgroundCalls: 10, charactersOfEach: 80 },
        },
      },
      {
        kind: 'replace',
        id: 'session-ad04',
        config: { scopeIndexEntries: 4096, pageBytes: 65536 },
      },
      {
        kind: 'replace',
        id: 'session-access',
        config: {
          ...releaseRowConfig('session-access'),
          requestJournalFile: join(options.storageRoot, 'request-queue.jsonl'),
        },
      },
      { kind: 'replace', id: 'agent-host', config: agentHostOperatorConfig() },
      {
        kind: 'replace',
        id: 'session-diagnostics-access',
        config: { diagnosticsKinds: [...DIAGNOSTICS_KINDS], maxRuns: 32, maxCallsPerRun: 64 },
      },
      {
        kind: 'replace',
        id: 'server-entry',
        config: {
          listenPort: options.port,
          callerTokenKeyFile: join(options.storageRoot, 'caller-token.key'),
        },
      },
      {
        kind: 'replace',
        id: 'telemetry',
        config: {
          implementation: 'node',
          outlet: { kind: 'stdout' },
          budgets: {
            maxRecordBytes: 65_536,
            maxQueueItems: 1024,
            maxQueueBytes: 1_048_576,
            maxOpenSegments: 16,
            maxLogTextLength: 4096,
            summaryIntervalMs: 1000,
          },
        },
      },
    ],
  }
}

function releaseRowConfig(id: string): Record<string, unknown> {
  const release = JSON.parse(readFileSync(distributionPath, 'utf8')) as {
    rows: { id: string; config: Record<string, unknown> }[]
  }
  return release.rows.find(entry => entry.id === id)?.config ?? {}
}

export function releaseMaxJsonDepth(): number {
  const depth = releaseRowConfig('storage')['maxJsonDepth']
  if (typeof depth !== 'number') throw new Error('the release storage row gives no maxJsonDepth')
  return depth
}

export function writeOperator(path: string, layer: unknown): void {
  writeFileSync(path, JSON.stringify(layer, null, 2), 'utf8')
}

export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return
  if (process.platform === 'win32')
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else child.kill('SIGKILL')
}

/** Ends a server that leads its own process group together with every process it started: a start that is given up
 *  leaves nothing that still writes in its state root. */
function abandon(child: ChildProcess): void {
  if (child.pid === undefined || process.platform === 'win32') return killTree(child)
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // The group is gone already.
  }
}

/** The starts a serve goes through one after the other: the daemon has its storage service accept before slot 1. */
const START_PHASES = 2

const parseRecords = (stdout: string): Rec[] =>
  stdout
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as Rec)

export type ServerOutcome = Readonly<{
  code: number | null
  records: Rec[]
  stdout: string
  stderr: string
}>

export type ServerHandle = Readonly<{
  pid: number | undefined
  command: readonly string[]
  port: number
  records(): Rec[]
  stdout(): string
  stderr(): string
  stop(): Promise<ServerOutcome>
  kill(): Promise<void>
  /** Settles with the exit code when the process ends by itself or is stopped. */
  exited: Promise<number | null>
}>

export function startServer(options: {
  stateRoot: string
  operatorPath: string
  port: number
  readinessTimeoutMs?: number
  extraCaPath?: string
  /** Keep only about this many characters of the newest output, cut at a line; a long walk would outgrow a string. */
  logTail?: number
  workers?: number
}): Promise<ServerHandle> {
  const args = [
    serverBin,
    'serve',
    '--distribution',
    testDistribution(options.stateRoot, options.workers),
    '--operator',
    options.operatorPath,
    '--readiness-timeout-ms',
    String(options.readinessTimeoutMs ?? READINESS_TIMEOUT_MS),
    '--shutdown-deadline-ms',
    String(SHUTDOWN_DEADLINE_MS),
    '--state-root',
    options.stateRoot,
    '--stop-on-stdin-close',
  ]
  const child = spawn(process.execPath, args, {
    env: {
      ...process.env,
      NO_COLOR: '1',
      ...(options.extraCaPath === undefined ? {} : { NODE_EXTRA_CA_CERTS: options.extraCaPath }),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  })
  const ended = new Promise<void>(resolve => {
    child.once('exit', () => resolve())
    child.once('error', () => resolve())
  })
  let stdout = ''
  let stderr = ''
  const kept = (text: string): string => {
    const tail = options.logTail
    if (tail === undefined || text.length <= 2 * tail) return text
    const cut = text.slice(-tail)
    return cut.slice(cut.indexOf('\n') + 1)
  }
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout = kept(stdout + chunk)))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = kept(stderr + chunk)))
  child.stdin.on('error', () => {})
  const closed = new Promise<number | null>(resolve => child.on('close', code => resolve(code)))
  const outcome = async (): Promise<ServerOutcome> => ({
    code: await closed,
    records: parseRecords(stdout),
    stdout,
    stderr,
  })
  const handle: ServerHandle = {
    pid: child.pid,
    command: [process.execPath, ...args],
    port: options.port,
    records: () => parseRecords(stdout),
    stdout: () => stdout,
    stderr: () => stderr,
    stop: () => {
      child.stdin.end()
      return outcome()
    },
    kill: async () => {
      abandon(child)
      await closed
    },
    exited: closed,
  }
  return new Promise((resolve, reject) => {
    const fail = (why: string) => {
      abandon(child)
      void ended.then(() => reject(new Error(`${why}\nstdout:\n${stdout}\nstderr:\n${stderr}`)))
    }
    const timer = setTimeout(
      () => fail('serve did not report startup in time'),
      START_PHASES * (options.readinessTimeoutMs ?? READINESS_TIMEOUT_MS) + 10_000,
    )
    const ready = () =>
      parseRecords(stdout).some(
        record => record.kind === 'startup-result' && record['accepting'] === true,
      )
    const poll = setInterval(() => {
      if (ready()) {
        clearTimeout(timer)
        clearInterval(poll)
        resolve(handle)
      }
    }, 20)
    child.once('error', error => {
      clearTimeout(timer)
      clearInterval(poll)
      fail(`serve did not start: ${error.message}`)
    })
    void closed.then(code => {
      if (ready()) return
      clearTimeout(timer)
      clearInterval(poll)
      fail(`serve exited with ${String(code)} before startup`)
    })
  })
}

export type CliRun = Readonly<{
  command: readonly string[]
  status: number | null
  stdout: string
  stderr: string
  result: Record<string, unknown> | undefined
}>

/** One `omne` process. The credential, when given, goes to stdin and never into the command line. */
export function runOmne(options: {
  args: readonly string[]
  home: string
  server: string
  credential?: string
  cwd: string
}): Promise<CliRun> {
  const env: Record<string, string> = {
    PATH: process.env['PATH'] ?? '',
    HOME: options.cwd,
    USERPROFILE: options.cwd,
    OMNE_HOME: options.home,
    OMNE_SERVER: options.server,
  }
  const systemRoot = process.env['SystemRoot']
  if (systemRoot !== undefined) env['SystemRoot'] = systemRoot
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliBin, ...options.args], { cwd: options.cwd, env })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', status => {
      let result: Record<string, unknown> | undefined
      try {
        const parsed: unknown = JSON.parse(stdout)
        if (typeof parsed === 'object' && parsed !== null)
          result = parsed as Record<string, unknown>
      } catch {
        result = undefined
      }
      resolve({ command: ['omne', ...options.args], status, stdout, stderr, result })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(options.credential === undefined ? '' : `${options.credential}\n`)
  })
}

export function savedLoginProof(home: string): string {
  const state = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8')) as {
    loginProof: string
  }
  return state.loginProof
}

export function savedLoginId(home: string): string {
  const { loginId } = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8')) as {
    loginId?: string
  }
  if (loginId === undefined) throw new Error('the saved login has no id')
  return loginId
}

export function savedTenant(home: string): string {
  const state = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8')) as { tenantId: string }
  return state.tenantId
}

export function cursorKeySpellings(stateRoot: string): string[] {
  const key = readFileSync(join(stateRoot, CURSOR_KEY_FILE))
  return [
    key.toString('hex'),
    key.toString('base64'),
    key.toString('base64url'),
    key.toString('latin1'),
  ]
}

export function leaked(
  haystack: string,
  secrets: Readonly<Record<string, readonly string[]>>,
): string[] {
  return Object.entries(secrets)
    .filter(([, spellings]) => spellings.some(spelling => haystack.includes(spelling)))
    .map(([label]) => label)
}

export function bodyOf(run: CliRun): Record<string, unknown> {
  const body = run.result?.['body']
  if (typeof body !== 'object' || body === null) throw new Error(`no body in: ${run.stdout}`)
  return body as Record<string, unknown>
}
