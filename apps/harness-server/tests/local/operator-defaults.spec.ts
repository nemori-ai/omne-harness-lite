import type { ServerSettings } from '../../src/local/settings.ts'
import { GRAPH_BODY_LIMITS } from '@omne-harness/agent-contract'
import { officialTools } from '../../src/official-declared.ts'
import { canvasConfig } from '../../src/rows/canvas/index.ts'
import { notificationConfig } from '../../src/rows/notification/index.ts'
import { notificationSessionConfig } from '../../src/rows/notification-session/index.ts'
import { drbConfig } from '../../src/rows/drb/index.ts'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  CHECKPOINT_STATE_MAX_BYTES,
  WAIT_REQUEST_MAX_BYTES,
  WAIT_RESPONSE_MAX_BYTES,
} from '@omne-harness/tool-contract/provider'
import { SEARCH_RANKING } from '../../src/entry/search-ranking.ts'
import { resolveLocations } from '../../src/local/locations.ts'
import { captureShellEnvironment, isSecretName, parseSettings } from '../../src/local/settings.ts'
import { loadTree } from '../../src/plugin-tree.ts'
import {
  LOCAL_CONCURRENT_MODEL_CALLS,
  LOCAL_DIAGNOSTICS_KINDS,
  LOCAL_DIAGNOSTICS_LIMITS,
  LOCAL_CLIENT_HISTORY_KINDS,
  LOCAL_HISTORY_KINDS,
  LocalProfileError,
  THREAD_IDLE_MS,
  externalRowInserts,
  localOperatorLayer,
  storageCloseDeadlineMs,
  type LocalOperatorInput,
} from '../../src/local/operator-defaults.ts'
import { shellArguments, WINDOWS_POWERSHELL_PRELUDE } from '../../src/local/shell-defaults.ts'
import { sessionAccessConfig } from '../../src/rows/session-access/index.ts'
import { sessionDiagnosticsAccessConfig } from '../../src/rows/session-diagnostics-access/index.ts'
import { toolRowsOperatorConfig } from '../r9/support.ts'

const memberDir = fileURLToPath(new URL('../..', import.meta.url))
const distribution = JSON.parse(
  readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
) as { rows: { id: string; plugin: string; config?: Record<string, unknown> }[] }
const releaseRow = (id: string) => distribution.rows.find(row => row.id === id)

function hostEnvironment(platform: NodeJS.Platform): Record<string, string> {
  const secrets = {
    OPENROUTER_API_KEY: 'sk-or-must-not-leak',
    GH_TOKEN: 'ghp-must-not-leak',
    AWS_SECRET_ACCESS_KEY: 'aws-must-not-leak',
    DB_PASSWORD: 'pw-must-not-leak',
    NPM_CONFIG_USERCONFIG: 'not-in-the-allowlist',
  }
  return platform === 'win32'
    ? { ...secrets, Path: 'C:\\Tools;C:\\Windows', SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\u' }
    : {
        ...secrets,
        PATH: '/opt/tools/bin:/usr/bin:/bin',
        HOME: '/u',
        LANG: 'C.UTF-8',
        XDG_RUNTIME_DIR: '/run/user/1000',
        DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
      }
}

function input(platform: NodeJS.Platform): LocalOperatorInput {
  const env = platform === 'win32' ? { OMNE_SERVER_HOME: 'C:\\h' } : { OMNE_SERVER_HOME: '/h' }
  const located = resolveLocations({ platform, env, home: platform === 'win32' ? 'C:\\u' : '/u' })
  if (located.kind !== 'located') throw new Error('fixture')
  return {
    distribution,
    locations: located.locations,
    settings: {
      version: 1,
      port: 8965,
      workspace: platform === 'win32' ? 'C:\\work' : '/work',
      shell: platform === 'win32' ? 'C:\\Windows\\System32\\pwsh.exe' : '/bin/bash',
      shellEnvironment: captureShellEnvironment(platform, hostEnvironment(platform)),
    },
    shutdownDeadlineMs: 10_000,
    platform,
  }
}

const configOf = (layer: ReturnType<typeof localOperatorLayer>, id: string) =>
  layer.ops.find(op => op.id === id)?.config

describe('localOperatorLayer over the bundled distribution', () => {
  const layer = localOperatorLayer(input('linux'))

  it('replaces only rows that the release has, and none that is a stub', () => {
    for (const op of layer.ops) {
      expect(op.kind).toBe('replace')
      expect(releaseRow(op.id)?.plugin, op.id).toBeDefined()
      expect(releaseRow(op.id)?.plugin, op.id).not.toBe('stubPlugin')
    }
  })

  it('gives the video decoder to Files, the transcription engines and the converter definitions together, or to none (C8)', () => {
    const tools = { ffmpeg: '/opt/ffmpeg', ffprobe: '/opt/ffprobe' }
    const read = localOperatorLayer({ ...input('linux'), video: tools })
    const decoder = { ...tools, budget: expect.any(Object) as unknown }
    expect(configOf(read, 'media-converters')).toEqual({ decoder: true })
    expect(configOf(read, 'media-engine-transcribe')).toEqual({ video: decoder })
    expect(configOf(read, 'tool-records')).toMatchObject({ video: decoder })
    expect(configOf(read, 'tool-bindings')).not.toHaveProperty('video')
    for (const id of ['media-converters', 'media-engine-transcribe'])
      expect(configOf(layer, id), id).toBeUndefined()
    expect(configOf(layer, 'tool-records')).not.toHaveProperty('video')
  })

  it('bounds the suspension content of a tool call so that each of its commits fits one storage command', () => {
    const config = layer.ops.find(item => item.id === 'storage')?.config
    const commandBytes = z.object({ maxCommandBytes: z.number() }).parse(config).maxCommandBytes
    expect(WAIT_REQUEST_MAX_BYTES * 2).toBeLessThanOrEqual(commandBytes / 2)
    expect(Math.ceil(CHECKPOINT_STATE_MAX_BYTES / 3) * 4).toBeLessThanOrEqual(commandBytes / 2)
    expect(WAIT_RESPONSE_MAX_BYTES).toBeLessThanOrEqual(commandBytes / 2)
  })

  it('lets a read wait as long as a caller watches a sent write, and never less than a read may run', () => {
    const storage = z
      .object({
        lockWaitMs: z.number(),
        readQueueTimeoutMs: z.number(),
        readObservationMs: z.number(),
      })
      .parse(configOf(layer, 'storage'))
    expect(storage.readQueueTimeoutMs).toBe(2 * storage.lockWaitMs)
    expect(storage.readQueueTimeoutMs).toBeGreaterThanOrEqual(storage.readObservationMs)
  })

  it('calls a read of a model result idle only past the longest the storage takes to turn one page: a commit and a read', () => {
    const storage = z
      .object({
        lockWaitMs: z.number(),
        readQueueTimeoutMs: z.number(),
        readObservationMs: z.number(),
      })
      .parse(configOf(layer, 'storage'))
    const commitMs = 4 * storage.lockWaitMs
    const { limits } = z
      .object({ limits: z.object({ readIdleMs: z.number() }) })
      .parse(configOf(layer, 'model-records'))
    expect(limits.readIdleMs).toBeGreaterThanOrEqual(
      commitMs + storage.readQueueTimeoutMs + storage.readObservationMs,
    )
  })

  it('names only the vault path for the secret custody, and no secret anywhere', () => {
    expect(configOf(layer, 'model-credential')).toBeUndefined()
    expect(configOf(layer, 'secret-custody')).toEqual({
      path: '/h/state/model-vault.json',
      keys: 'platform',
    })
    expect(configOf(layer, 'settings')).toBeUndefined()
    expect(JSON.stringify(layer)).not.toMatch(/factorySecret|must-not-leak/)
  })

  it('gives the storage room for the deepest body a graph category allows: a body kept as a tree takes three levels per level of its JSON', () => {
    const depth = releaseRow('storage')?.config?.['maxJsonDepth']
    expect(depth).toBeGreaterThanOrEqual(3 * GRAPH_BODY_LIMITS.maxDepth + 16)
  })

  it('keeps the values the release owns: maxJsonDepth, jointCommits, coordination', () => {
    expect(configOf(layer, 'storage')).toMatchObject({
      maxJsonDepth: releaseRow('storage')?.config?.['maxJsonDepth'],
      storageRoot: '/h/state/storage',
    })
    expect(configOf(layer, 'agent-host')).toMatchObject({
      jointCommits: releaseRow('agent-host')?.config?.['jointCommits'],
      coordination: releaseRow('agent-host')?.config?.['coordination'],
    })
  })

  it('hands the work on after 2000 steps, and stops a run that cannot hand on at twice as many, at four calls a step', () => {
    expect(configOf(layer, 'context-compaction')).toEqual({
      handoff: { distortionThreshold: 0.05, steps: 2000 },
    })
    expect(configOf(layer, 'agent-host')).toMatchObject({ maxLoopCalls: 16_000 })
    expect(configOf(layer, 'agent-host')).not.toHaveProperty('maxRunSteps')
  })

  it('gives the retry values to the Model host, and none to the Agent', () => {
    expect(configOf(layer, 'agent-host')).not.toHaveProperty('modelRetry')
    expect(configOf(layer, 'model-host')).toMatchObject({
      retry: {
        policy: { maxAttempts: 8, maxElapsedMs: 600_000, jitter: 0.5 },
        replayResend: { max: 1 },
        sizeResend: { max: 4 },
      },
    })
  })

  describe('the storage thread limits of the settings', () => {
    const threadLimits = (config: Record<string, unknown> | undefined) => ({
      maxWorkers: config?.['maxWorkers'],
      reservedWriterSlots: config?.['reservedWriterSlots'],
      maxReadWorkersPerDomain: config?.['maxReadWorkersPerDomain'],
    })
    const withStorage = (storage?: Record<string, number>) => {
      const base = input('linux')
      return localOperatorLayer({
        ...base,
        settings: { ...base.settings, ...(storage === undefined ? {} : { storage }) },
      })
    }

    it('are 32, 4 and 2 when the settings give no storage object', () => {
      expect(threadLimits(configOf(withStorage(), 'storage'))).toEqual({
        maxWorkers: 32,
        reservedWriterSlots: 4,
        maxReadWorkersPerDomain: 2,
      })
    })

    it('take the value of each key that the settings give, and keep the default of the others', () => {
      expect(threadLimits(configOf(withStorage({ maxWorkers: 48 }), 'storage'))).toEqual({
        maxWorkers: 48,
        reservedWriterSlots: 4,
        maxReadWorkersPerDomain: 2,
      })
      expect(
        threadLimits(
          configOf(
            withStorage({ maxWorkers: 8, reservedWriterSlots: 0, maxReadWorkersPerDomain: 3 }),
            'storage',
          ),
        ),
      ).toEqual({ maxWorkers: 8, reservedWriterSlots: 0, maxReadWorkersPerDomain: 3 })
    })

    it('seat a write thread for at least 60 seconds before another domain may take it, and let a waiting domain wait 120', () => {
      const storage = configOf(withStorage(), 'storage') as Record<string, unknown>
      expect({
        minStay: storage['writerMinStayMs'],
        wait: storage['slotWaitMs'],
        lockWait: storage['lockWaitMs'],
      }).toEqual({ minStay: 60_000, wait: 120_000, lockWait: 5000 })
      expect(storage).not.toHaveProperty('writerPinMs')
    })
  })

  describe('the limits of one worker process, against the hot sessions it is designed for', () => {
    const storage = configOf(layer, 'storage') as Record<string, number>
    const tools = configOf(layer, 'tool-records') as {
      capacity: number
      configuration: { queueCapacity: number }
    }
    const agent = configOf(layer, 'agent-host') as { toolConcurrency: number }
    const hot = 16
    const READS_A_STARTING_SESSION_ISSUES = 18

    it('let the sessions share threads of the storage: a hot one takes an open file, and there is room for all', () => {
      const { maxWorkers, ownerWriterThreads, maxOwnerWriters } = storage
      expect({ maxWorkers, ownerWriterThreads, maxOwnerWriters }).toEqual({
        maxWorkers: 32,
        ownerWriterThreads: 8,
        maxOwnerWriters: 256,
      })
      expect(maxOwnerWriters).toBeGreaterThanOrEqual(hot)
      expect(agent.toolConcurrency).toBe(8)
    })

    it('hold every tool call and every model call those sessions may have under way', () => {
      expect(tools.capacity).toBeGreaterThanOrEqual(hot * agent.toolConcurrency)
      expect(tools.configuration.queueCapacity).toBeGreaterThanOrEqual(agent.toolConcurrency)
      expect(LOCAL_CONCURRENT_MODEL_CALLS).toBeGreaterThanOrEqual(hot)
    })

    it('let a write wait for its place as long as it may wait for the lock', () => {
      expect(storage['admissionWaitMs']).toBeGreaterThanOrEqual(Number(storage['lockWaitMs']))
      expect(storage['admissionWaitMs']).toBe(5000)
    })

    it('count the writes under way before the bytes of their answers: two for every thread', () => {
      const byBytes = Math.floor(
        Number(storage['globalWriteResponseBytes']) / Number(storage['maxOperationResponseBytes']),
      )
      expect(byBytes).toBeGreaterThanOrEqual(2 * Number(storage['maxWorkers']))
      expect(byBytes).toBeLessThanOrEqual(Number(storage['globalAdmissionLimit']))
    })

    it('let one domain take the reads of those sessions starting at once, under way or waiting', () => {
      const places = 2 * Number(storage['readQueuePerDomain'])
      expect(places).toBeGreaterThanOrEqual(hot * READS_A_STARTING_SESSION_ISSUES)
      expect(storage['readQueueGlobal']).toBeGreaterThanOrEqual(
        2 * Number(storage['readQueuePerDomain']),
      )
    })

    it('grow with the thread count the settings give, and never go below the fixed values they had before', () => {
      const base = input('linux')
      const sized = (maxWorkers: number) => {
        const config = configOf(
          localOperatorLayer({ ...base, settings: { ...base.settings, storage: { maxWorkers } } }),
          'storage',
        )
        return {
          answers: config?.['globalWriteResponseBytes'],
          perDomain: config?.['readQueuePerDomain'],
          everyDomain: config?.['readQueueGlobal'],
        }
      }
      expect(sized(64)).toEqual({ answers: 268_435_456, perDomain: 512, everyDomain: 2048 })
      expect(sized(32)).toEqual({ answers: 134_217_728, perDomain: 256, everyDomain: 1024 })
      expect(sized(8)).toEqual({ answers: 33_554_432, perDomain: 64, everyDomain: 256 })
      expect(sized(5)).toEqual({ answers: 33_554_432, perDomain: 40, everyDomain: 256 })
    })

    it('have session writers share threads only where the numbers of the settings leave room for them', () => {
      const base = input('linux')
      const threadsOf = (limits: object) =>
        configOf(
          localOperatorLayer({ ...base, settings: { ...base.settings, storage: limits } }),
          'storage',
        )?.['ownerWriterThreads']
      expect(threadsOf({})).toBe(8)
      expect(threadsOf({ maxWorkers: 16 })).toBe(8)
      expect(threadsOf({ maxWorkers: 15 })).toBeUndefined()
      expect(threadsOf({ maxWorkers: 16, reservedWriterSlots: 12 })).toBeUndefined()
      expect(threadsOf({ reservedWriterSlots: 1 })).toBeUndefined()
    })

    it('try a refused hand-over of a round again within tens of milliseconds, every 160 in the first second, and for as long as before', () => {
      const delays = (
        configOf(layer, 'session-provider') as {
          policy: { advance: { retryDelaysMs: number[] } }
        }
      ).policy.advance.retryDelaysMs
      expect(delays).toEqual([
        20, 40, 80, 160, 160, 160, 160, 160, 320, 640, 1280, 2500, 5000, 30_000,
      ])
      expect(delays.reduce((sum, each) => sum + each, 0)).toBeGreaterThanOrEqual(36_000)
    })
  })

  describe('the storage quotas of one share', () => {
    const quotas = (config: Record<string, unknown> | undefined) => ({
      readQueuePerShare: config?.['readQueuePerShare'],
      admissionPerShare: config?.['admissionPerShare'],
    })
    const withStorage = (storage?: Record<string, number>) => {
      const base = input('linux')
      return localOperatorLayer({
        ...base,
        settings: { ...base.settings, ...(storage === undefined ? {} : { storage }) },
      })
    }

    it('are 4 reads and 8 commits when the settings give none, each within what its domain may hold', () => {
      const config = configOf(withStorage(), 'storage')
      expect(quotas(config)).toEqual({ readQueuePerShare: 4, admissionPerShare: 8 })
      expect(config?.['readQueuePerDomain']).toBeGreaterThanOrEqual(4)
      expect(config?.['admissionQueueLimit']).toBeGreaterThanOrEqual(8)
    })

    it('take the value the settings give, each by itself', () => {
      expect(quotas(configOf(withStorage({ readQueuePerShare: 6 }), 'storage'))).toEqual({
        readQueuePerShare: 6,
        admissionPerShare: 8,
      })
      expect(quotas(configOf(withStorage({ admissionPerShare: 16 }), 'storage'))).toEqual({
        readQueuePerShare: 4,
        admissionPerShare: 16,
      })
    })
  })

  describe('how large a request to a model may be', () => {
    const sizes = (modelRequests?: ServerSettings['modelRequests']) => {
      const base = input('linux')
      const settings = { ...base.settings, ...(modelRequests && { modelRequests }) }
      const records = z
        .object({ sendStage: z.object({ transportLimits: z.record(z.string(), z.json()) }) })
        .parse(configOf(localOperatorLayer({ ...base, settings }), 'model-records'))
      const { maxRequestBytes, carriedMediaBytes } = records.sendStage.transportLimits
      return { maxRequestBytes, carriedMediaBytes }
    }

    it('is what each model takes, with eight million bytes of media from earlier, when the settings say nothing', () => {
      expect(sizes()).toEqual({ maxRequestBytes: 'per-model', carriedMediaBytes: 8_000_000 })
    })

    it('is what the settings say, each by itself', () => {
      expect(sizes({ maxBytes: 100_000_000 })).toEqual({
        maxRequestBytes: 100_000_000,
        carriedMediaBytes: 8_000_000,
      })
      expect(sizes({ carriedMediaBytes: 30_000_000 })).toEqual({
        maxRequestBytes: 'per-model',
        carriedMediaBytes: 30_000_000,
      })
    })
  })

  it('a call goes out as often as its retry policy may ask', () => {
    const layer = localOperatorLayer(input('linux'))
    const policy = z
      .object({ retry: z.object({ policy: z.object({ maxAttempts: z.number() }) }) })
      .parse(configOf(layer, 'model-host')).retry.policy
    expect(configOf(layer, 'model-records')).toMatchObject({
      limits: { sends: policy.maxAttempts },
    })
  })

  it('admits LOCAL_CONCURRENT_MODEL_CALLS model calls of one tenant at once on every bound', () => {
    const calls = LOCAL_CONCURRENT_MODEL_CALLS
    expect(calls).toBe(20)
    const records = z
      .object({
        limits: z.object({ unacknowledgedResults: z.number() }),
        sendStage: z.object({
          warmFirst: z.object({ waitMs: z.number() }),
          network: z.object({ maxConnections: z.number() }),
        }),
      })
      .parse(configOf(layer, 'model-records'))
    expect(records.limits.unacknowledgedResults).toBe(calls)
    // A first request waits five seconds at most for another that writes the same beginning.
    expect(records.sendStage.warmFirst).toEqual({ waitMs: 5000 })
    expect(records.sendStage.network.maxConnections).toBe(calls)
    // Nineteen keep-alives still cost less than writing the prefix again: a read is a twentieth of a write.
    expect(configOf(layer, 'model-host')).toMatchObject({
      runtime: { keepAlive: { marginMs: 120_000, spareMs: 15_000, most: 19 } },
      host: { concurrencyLimit: calls },
      results: {
        maxConcurrentCalls: calls,
        maxPendingAccountsPerTenant: calls,
        delaysMs: [1000, 5000, 30_000],
      },
    })
  })

  it('gives the tenant-assets row the assets root of the state and the skills row the shared search parameters, only when the release has the rows', () => {
    expect(configOf(layer, 'tenant-assets')).toEqual({
      packageRoot: input('linux').locations.assetsRoot,
    })
    expect(configOf(layer, 'skills')).toEqual({ ranking: SEARCH_RANKING })
    expect(configOf(layer, 'session-history-index')).toEqual({
      root: input('linux').locations.historyIndexRoot,
      idleMs: THREAD_IDLE_MS,
    })
    expect(configOf(layer, 'session-history-meaning')).toEqual({
      root: input('linux').locations.historyIndexRoot,
      models: input('linux').locations.historyMeaningModels,
    })
    expect(configOf(layer, 'media-storage-local')).toEqual({
      root: input('linux').locations.mediaRoot,
    })
    expect(configOf(layer, 'plugin-server')).toEqual({
      floorDirectory: input('linux').locations.pluginFloorDir,
    })
    const { stateDir, settingsFile } = input('linux').locations
    expect(configOf(layer, 'plugin-access')).toEqual({
      operatorRows: { stateRoot: stateDir, settingsFile, directory: `${stateDir}/operator-rows` },
    })
    const without = localOperatorLayer({
      ...input('linux'),
      distribution: { rows: [{ id: 'session-handoff', config: { combinationVersion: 'v' } }] },
    })
    expect(without.ops.map(op => op.id)).toEqual(
      layer.ops
        .map(op => op.id)
        .filter(
          id =>
            ![
              'tenant-assets',
              'skills',
              'secret-custody',
              'notification',
              'notification-session',
              'dispatch',
              'canvas',
              'drb',
              'workspace',
              'session-history-index',
              'session-history-meaning',
              'media-storage-local',
              'plugin-server',
              'plugin-access',
              'execution-sandbox',
            ].includes(id),
        ),
    )
  })

  it('gives the DRB row the bound of one question to a resource kind, and its schema gives the wait of its maintenance', () => {
    expect(drbConfig.parse(configOf(layer, 'drb'))).toEqual({
      kindTimeoutMs: 10_000,
      retryMs: 300_000,
    })
  })

  it('gives the row that puts deliveries into sessions the least time between two strong units, as its schema takes it', () => {
    expect(notificationSessionConfig.parse(configOf(layer, 'notification-session'))).toEqual({
      minIntervalMs: 600_000,
    })
  })

  it('gives the notification row one whole policy that its schema takes, with the person reached in the application and an agent in its session', () => {
    const config = configOf(layer, 'notification')
    expect(Object.keys(config ?? {})).toEqual(['policy'])
    const parsed = notificationConfig.parse(config)
    expect(parsed.policy.recipients).toEqual({
      person: { channel: 'in-app', minLevel: 'weak' },
      agent: { channel: 'session-input', minLevel: 'weak' },
    })
    expect(parsed.policy.retry.backoffMs.length).toBeLessThan(parsed.policy.retry.maxAttempts)
  })

  it('gives the canvas row one whole policy that its schema takes', () => {
    const config = configOf(layer, 'canvas')
    expect(Object.keys(config ?? {})).toEqual(['policy'])
    expect(canvasConfig.safeParse(config).success).toBe(true)
  })

  it('does not overwrite any key that the release gives a replaced row', () => {
    const profileOnly = localOperatorLayer({
      ...input('linux'),
      distribution: { rows: [{ id: 'session-handoff', config: { combinationVersion: 'v' } }] },
    })
    for (const op of profileOnly.ops) {
      const release = Object.keys(releaseRow(op.id)?.config ?? {})
      const own = Object.keys(op.config)
      expect(
        own.filter(key => release.includes(key)),
        op.id,
      ).toEqual([])
    }
  })

  it('takes the combination version of session-handoff for the three rows that need it', () => {
    const version = releaseRow('session-handoff')?.config?.['combinationVersion']
    for (const id of ['session-storage', 'model-records', 'tool-records'])
      expect(configOf(layer, id)?.['combinationVersion'], id).toBe(version)
  })

  it('puts the request journal of session-access in the storage root, beside the release values', () => {
    expect(configOf(layer, 'session-access')).toEqual({
      ...releaseRow('session-access')?.config,
      requestJournalFile: `${input('linux').locations.storageRoot}/request-queue.jsonl`,
    })
    expect(sessionAccessConfig.safeParse(configOf(layer, 'session-access')).success).toBe(true)
  })

  it('opens governance beside the release values without an installation concurrency setting', () => {
    expect(configOf(layer, 'governance')).toEqual(releaseRow('governance')?.config)
    expect(configOf(layer, 'governance')).not.toHaveProperty('installationConcurrency')
  })

  it('gives the diagnostics access row the three projection settings together, valid for its configuration', () => {
    expect(configOf(layer, 'session-diagnostics-access')).toEqual({
      diagnosticsKinds: [...LOCAL_DIAGNOSTICS_KINDS],
      ...LOCAL_DIAGNOSTICS_LIMITS,
    })
    expect(
      sessionDiagnosticsAccessConfig.safeParse(configOf(layer, 'session-diagnostics-access'))
        .success,
    ).toBe(true)
  })

  it('lists the Run frame, the tool messages and why a session froze in the history, and uses the settings port', () => {
    expect(configOf(layer, 'server-entry')).toEqual({
      listenPort: 8965,
      callerTokenKeyFile: `${input('linux').locations.storageRoot}/caller-token.key`,
    })
    expect(LOCAL_HISTORY_KINDS).toEqual(
      expect.arrayContaining([
        'run.started',
        'run.terminal',
        'message.tool',
        'message.system_reminder',
        'session.frozen',
      ]),
    )
    // The client reads the bindings of the calls and how those in the background ended, what a loop's own calls left for a person and how each input
    // was routed (a live call's frames ride on it); an agent reading sessions with the Sessions tool reads none.
    expect(LOCAL_CLIENT_HISTORY_KINDS).toEqual([
      ...LOCAL_HISTORY_KINDS,
      'call.bound',
      'call.background-settled',
      'run.call-recorded',
      'intake.routed',
      'session.workspace-changed',
      'session.compaction-ended',
      'message.compaction',
    ])
    expect(LOCAL_HISTORY_KINDS).not.toContain('call.bound')
    expect(LOCAL_HISTORY_KINDS).not.toContain('call.background-settled')
    expect(LOCAL_HISTORY_KINDS).not.toContain('run.call-recorded')
    expect(LOCAL_HISTORY_KINDS).not.toContain('intake.routed')
    expect(LOCAL_HISTORY_KINDS).not.toContain('session.workspace-changed')
    expect(LOCAL_HISTORY_KINDS).not.toContain('session.compaction-ended')
    expect(LOCAL_HISTORY_KINDS).not.toContain('message.compaction')
  })

  const resultBounds = z.record(z.string(), z.object({ resultMaxBytes: z.number() }))
  const localBounds = () =>
    resultBounds.parse(
      z.object({ construction: z.unknown() }).parse(configOf(layer, 'tool-host')).construction,
    )

  it('bounds every tool result above the inline threshold, and the Tools reply within it', () => {
    const inline = z
      .object({
        configuration: z.object({ offloading: z.object({ maxInlineUtf8Bytes: z.number() }) }),
      })
      .parse(configOf(layer, 'tool-records')).configuration.offloading.maxInlineUtf8Bytes
    const official = Object.fromEntries(
      officialTools().map(({ name, construction }) => [name, construction]),
    )
    const bounds = { ...localBounds(), ...resultBounds.parse(official) }
    expect(Object.keys(bounds).sort()).toEqual([
      'Agents',
      'AppView',
      'Ask',
      'BkgToolCalls',
      'Browser',
      'Calendar',
      'Canvas',
      'Code',
      'Computer',
      'DRB',
      'DynamicWorkflow',
      'Files',
      'Goal',
      'IM',
      'IsolatedCopies',
      'Jobs',
      'LongRun',
      'Loops',
      'Models',
      'Notifications',
      'Office',
      'OmneExtensionPoints',
      'OmneExtensions',
      'Schedules',
      'Screen',
      'Sessions',
      'Shell',
      'Skills',
      'SwitchWorkspace',
      'TodoItems',
      'Tools',
      'Usage',
      'Web',
      'Workspace',
    ])
    for (const tool of [
      'Shell',
      'Files',
      'Web',
      'TodoItems',
      'Ask',
      'Skills',
      'Sessions',
      'Agents',
      'DynamicWorkflow',
      'Models',
      'Usage',
      'Goal',
      'OmneExtensionPoints',
      'OmneExtensions',
      'Code',
    ])
      expect(bounds[tool]?.resultMaxBytes, tool).toBeGreaterThan(inline)
    for (const tool of [
      'Tools',
      'BkgToolCalls',
      'Calendar',
      'Schedules',
      'Jobs',
      'Notifications',
      'DRB',
      'Canvas',
      'SwitchWorkspace',
      'Workspace',
      'IsolatedCopies',
      'Loops',
      'Screen',
      'Browser',
      'Computer',
    ])
      expect(bounds[tool]?.resultMaxBytes, tool).toBeLessThanOrEqual(inline)
  })

  it('gives the test operator layer the tool result bounds of the local profile', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'omne-result-bounds-')))
    try {
      const { construction } = toolRowsOperatorConfig({ storageRoot: join(base, 'storage') })
      const tests = resultBounds.parse(construction)
      for (const [tool, bound] of Object.entries(localBounds()))
        expect(tests[tool]?.resultMaxBytes, tool).toBe(bound.resultMaxBytes)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('gives the workspace as the default directory of sessions, and to no tool or provider', () => {
    expect(configOf(layer, 'session-ad03')).toMatchObject({ defaultDirectory: '/work' })
    expect(configOf(layer, 'tool-host')).toMatchObject({
      construction: { Shell: { executable: '/bin/bash', argsPrefix: ['-c'] } },
    })
    const construction = (configOf(layer, 'tool-host') as { construction: Record<string, object> })
      .construction
    expect(Object.keys(construction['Shell']!)).not.toContain('cwd')
    expect(construction['Files']).toEqual({
      resultMaxBytes: 1_048_576,
      publishMaxBytes: 16 * 1024 ** 3,
      openMaxBytes: 20_971_520,
      openVideoMaxBytes: 268_435_456,
      imageMaxWidth: 16384,
      imageMaxHeight: 16384,
      imageMaxDecodedBytes: 134_217_728,
      imageConcurrency: 2,
    })
    expect(configOf(layer, 'tool-records')).not.toHaveProperty('filesRoot')
    expect(configOf(layer, 'execution-host')).toEqual({
      stateDirectory: '/h/state/host-files',
      overwritten: { retainedBytes: 268_435_456, keepMs: 1_209_600_000 },
    })
    expect(configOf(layer, 'workspace')).toEqual({
      node: 'local',
      mergeDirectory: expect.stringMatching(/workspace-merges$/) as string,
      checkpointsDirectory: expect.stringMatching(/workspace-checkpoints$/) as string,
      copiesDirectory: expect.stringMatching(/workspace-copies$/) as string,
      sentParts: { heldBytes: 67_108_864, keepMs: 600_000 },
      pluginReads: { maxConcurrent: 32, perTenant: 16, perCall: 8, waitMs: 15_000 },
    })
  })

  it('gives the telemetry row its seven budgets and leaves the implementation and the outlet to the release', () => {
    const telemetry = configOf(layer, 'telemetry')
    expect(telemetry).toMatchObject({ implementation: 'node', outlet: { kind: 'stdout' } })
    const budgets = z
      .object({
        maxRecordBytes: z.number().int().positive(),
        maxQueueItems: z.number().int().positive(),
        maxQueueBytes: z.number().int().positive(),
        maxOpenSegments: z.number().int().positive(),
        maxLogTextLength: z.number().int().positive(),
        summaryIntervalMs: z.number().int().positive(),
        maxSegmentLifetimeMs: z.number().int().positive(),
      })
      .strict()
      .safeParse(telemetry?.['budgets'])
    expect(budgets.success, JSON.stringify(budgets)).toBe(true)
    expect(Object.keys(telemetry ?? {}).sort()).toEqual(['budgets', 'implementation', 'outlet'])
  })

  const toolHost = z.object({
    construction: z.object({ Shell: z.object({ env: z.record(z.string(), z.string()) }) }),
  })
  const shellEnv = (l: ReturnType<typeof localOperatorLayer>) =>
    toolHost.parse(configOf(l, 'tool-host')).construction.Shell.env

  it('gives the shell the saved allowlist, PATH included, and its own temp directory', () => {
    expect(shellEnv(layer)).toEqual({
      PAGER: 'cat',
      GIT_PAGER: 'cat',
      GIT_EDITOR: 'true',
      GIT_TERMINAL_PROMPT: '0',
      PATH: '/opt/tools/bin:/usr/bin:/bin',
      HOME: '/u',
      LANG: 'C.UTF-8',
      XDG_RUNTIME_DIR: '/run/user/1000',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
      TMPDIR: '/h/state/host-files',
    })
    expect(shellEnv(localOperatorLayer(input('win32')))).toEqual({
      GIT_PAGER: 'cat',
      GIT_EDITOR: 'true',
      GIT_TERMINAL_PROMPT: '0',
      PATH: 'C:\\Tools;C:\\Windows',
      SystemRoot: 'C:\\Windows',
      WINDIR: 'C:\\Windows',
      USERPROFILE: 'C:\\u',
      TEMP: 'C:\\h\\state\\host-files',
      TMP: 'C:\\h\\state\\host-files',
    })
  })

  it('git waits for nobody in the shell of an agent, and what the settings name wins', () => {
    const base = input('linux')
    const saved = { ...base.settings.shellEnvironment, PAGER: 'less -FRX' }
    const env = shellEnv(
      localOperatorLayer({ ...base, settings: { ...base.settings, shellEnvironment: saved } }),
    )
    expect(env['PAGER']).toBe('less -FRX')
    expect(env['GIT_PAGER']).toBe('cat')
  })

  it('no variable of the host that looks like a secret reaches the shell', () => {
    for (const platform of ['linux', 'win32'] as const) {
      const env = shellEnv(localOperatorLayer(input(platform)))
      expect(Object.keys(env).filter(isSecretName), platform).toEqual([])
      expect(JSON.stringify(env), platform).not.toMatch(/must-not-leak|not-in-the-allowlist/)
    }
  })

  it('drops a secret-like name even from settings that bypassed the schema', () => {
    const planted = input('linux')
    const layered = localOperatorLayer({
      ...planted,
      settings: {
        ...planted.settings,
        shellEnvironment: { ...planted.settings.shellEnvironment, OPENROUTER_API_KEY: 'x' },
      },
    })
    expect(shellEnv(layered)).not.toHaveProperty('OPENROUTER_API_KEY')
  })

  it('negative control: a distribution without session-handoff cannot be served by the profile', () => {
    expect(() => localOperatorLayer({ ...input('linux'), distribution: { rows: [] } })).toThrow(
      LocalProfileError,
    )
  })
})

describe('shellArguments', () => {
  it.each([
    ['win32', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'ps'],
    ['win32', 'C:\\Program Files\\PowerShell\\7\\PWSH.EXE', 'ps'],
    ['linux', '/usr/bin/pwsh', 'ps-posix'],
    ['linux', '/bin/bash', 'posix'],
    ['linux', '/bin/sh', 'posix'],
  ] as const)('%s %s takes the %s arguments', (platform, executable, kind) => {
    const expected = {
      ps: [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        WINDOWS_POWERSHELL_PRELUDE,
      ],
      'ps-posix': ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'],
      posix: ['-c'],
    }[kind]
    expect(shellArguments(platform, executable)).toEqual(expected)
  })
})

describe('storageCloseDeadlineMs', () => {
  it.each([
    [10_000, 9000],
    [2000, 1000],
    [1500, 750],
    [1, 1],
  ])('D = %i gives %i, never above D', (deadline, close) => {
    expect(storageCloseDeadlineMs(deadline)).toBe(close)
    expect(storageCloseDeadlineMs(deadline)).toBeLessThanOrEqual(deadline)
  })
})

describe('the browser host of the local settings', () => {
  const executable = '/Applications/Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser'

  it('gives the host row the program the settings name, and no browser where they name none', () => {
    const base = input('darwin')
    const plain = configOf(localOperatorLayer(base), 'execution-host')
    const named = localOperatorLayer({
      ...base,
      settings: { ...base.settings, browserHost: executable },
    })
    expect(plain).toHaveProperty('stateDirectory')
    expect(plain).not.toHaveProperty('browser')
    expect(configOf(named, 'execution-host')).toEqual({ ...plain, browser: { executable } })
    const proxy = { server: 'http://user:pass@gate.example:8080', bypass: 'localhost,127.0.0.1' }
    const proxied = localOperatorLayer({
      ...base,
      settings: { ...base.settings, browserHost: executable, browserProxy: proxy },
    })
    expect(configOf(proxied, 'execution-host')).toEqual({
      ...plain,
      browser: { executable, proxy },
    })
  })

  it('takes an absolute path only', () => {
    const settings = { ...input('darwin').settings, browserHost: executable }
    expect(parseSettings(settings)).toEqual({ kind: 'read', settings })
    expect(parseSettings({ ...settings, browserHost: 'Omne Agent Browser' })).toMatchObject({
      kind: 'invalid',
    })
  })
})

describe('the desktop of the local settings', () => {
  const helper = '/versions/v1/computer-helper/omne.app'
  const rowOf = (settings: object) => {
    const base = input('darwin')
    const named = localOperatorLayer({ ...base, settings: { ...base.settings, ...settings } })
    return configOf(named, 'execution-host')
  }

  it('gives the host row the helper and the tenant the settings name, and nothing where they name none', () => {
    expect(rowOf({})).not.toHaveProperty('computer')
    expect(rowOf({ computerHelper: helper, computerTenant: 't' })).toMatchObject({
      computer: {
        helper,
        stopped: expect.stringMatching(/^\/.+\/computer-stopped\.json$/u) as string,
        tenant: 't',
        exclusions: [],
      },
    })
  })

  it('keeps the agent out of the browsers of the person where it has one of its own', () => {
    expect(rowOf({ computerHelper: helper, browserHost: '/browser' })).toMatchObject({
      computer: {
        exclusions: [
          { what: { opens: 'web-addresses' }, words: expect.stringContaining('Browser') as string },
        ],
      },
    })
  })
})

describe('external rows of the local settings', () => {
  const lastRelease = loadTree(
    distribution,
    { ops: [] },
    distribution.rows.map(row => row.plugin),
  ).rows.at(-1)!.id
  const ext = [
    { id: 'ext-a', directory: '/versions/a', config: {} },
    { id: 'ext-b', directory: '/versions/b', config: { k: 1 } },
  ]

  it('the settings file may list external rows; a relative directory is not valid', () => {
    const settings = { ...input('linux').settings, externalRows: ext }
    expect(parseSettings(settings)).toEqual({ kind: 'read', settings })
    const relative = parseSettings({
      ...settings,
      externalRows: [{ id: 'ext', directory: 'versions/a', config: {} }],
    })
    expect(relative).toMatchObject({ kind: 'invalid' })
  })

  it('each becomes an insert after the last release row, in the order listed', () => {
    expect(externalRowInserts(distribution, ext)).toEqual([
      { kind: 'insert', after: lastRelease, row: ext[0] },
      { kind: 'insert', after: 'ext-a', row: ext[1] },
    ])
    expect(externalRowInserts(distribution, [])).toEqual([])
  })

  it('the tree gets them after every release row and keeps the release rows as they were', () => {
    const allowlist = [...new Set(distribution.rows.map(row => row.plugin))]
    const plain = loadTree(distribution, { ops: [] }, allowlist)
    const tree = loadTree(distribution, { ops: externalRowInserts(distribution, ext) }, allowlist)
    expect(tree.rows.slice(0, -2)).toEqual(plain.rows)
    expect(tree.rows.slice(-2).map(row => row.id)).toEqual(['ext-a', 'ext-b'])
    expect(tree.named).toEqual(['/versions/a', '/versions/b'])
  })

  it('a distribution without rows takes no external row', () => {
    expect(() => externalRowInserts({ rows: [] }, ext)).toThrow(LocalProfileError)
    expect(() => externalRowInserts({ rows: [] }, ext)).toThrow(
      'the distribution has no row to place the external rows after',
    )
    expect(externalRowInserts({ rows: [] }, [])).toEqual([])
    expect(externalRowInserts({ rows: [] })).toEqual([])
  })
})

describe('the publish limit of Files comes from the product limits of media (C2)', () => {
  const withMedia = (config: unknown) => ({
    ...input('linux'),
    distribution: {
      rows: distribution.rows.map(row => (row.id === 'media' ? { ...row, config } : row)),
    },
  })
  const files = (layer: ReturnType<typeof localOperatorLayer>) =>
    (configOf(layer, 'tool-host') as { construction: Record<string, Record<string, number>> })
      .construction['Files']!

  it('is the largest product limit, follows the media row, and leaves the limit of open alone', () => {
    const MIB = 1024 * 1024
    const shipped = files(localOperatorLayer(input('linux')))
    expect(shipped['publishMaxBytes']).toBe(16 * 1024 * MIB)
    const smaller = files(
      localOperatorLayer(withMedia({ productMaxBytes: { video: 64 * MIB, file: 48 * MIB } })),
    )
    expect(smaller['publishMaxBytes']).toBe(64 * MIB)
    expect(smaller['openMaxBytes']).toBe(shipped['openMaxBytes'])
    const uploads = files(localOperatorLayer(withMedia({ maxBytes: { file: MIB } })))
    expect(uploads['publishMaxBytes']).toBe(shipped['publishMaxBytes'])
  })

  it('refuses to start over a media row it cannot read, and says where', () => {
    expect(() => localOperatorLayer(withMedia({ productMaxBytes: { video: 0 } }))).toThrow(
      /media row of the distribution is not valid at productMaxBytes\.video/,
    )
  })
})
