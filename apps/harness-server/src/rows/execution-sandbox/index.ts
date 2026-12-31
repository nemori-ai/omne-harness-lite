import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { createEgressProxy, type EgressProxy } from '@omne-harness/egress-proxy'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import {
  createHostFilesDomain,
  createHostFilesProvider,
} from '@omne-harness/execution-environment-host-local'
import {
  createListeningReader,
  createSandboxProvider,
  createSeatbeltBackend,
  installedPlaces,
  isOwnProcess,
  secretPlaces,
  type SandboxBackend,
  type SandboxMachine,
} from '@omne-harness/execution-environment-sandbox'
import { tenantCodec } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool/digest'
import { defineRow } from '../../row.ts'
import { workspaceToolsIn } from '../tool-host/script-host.ts'
import { sandboxConfig, type SandboxConfig } from './config.ts'
import { connectionRecord } from './connections.ts'
import { hostProxy } from './host-proxy.ts'
import { recordSandboxStanding, type SandboxStanding } from './standing.ts'

const PROVIDER = { [executionEnvironmentKey]: { caller: 'provider' as const } }

function machineOf(ctx: Context, config: SandboxConfig): SandboxMachine {
  const home = homedir()
  return {
    home,
    hidden: [
      ...secretPlaces(home),
      ...config.secrets.map(root => ({ root, as: 'refused' }) as const),
      ...config.own.roots.map(
        root =>
          ({
            root,
            as: 'absent',
            shown: config.own.shown,
            mayHold: [...config.own.worked, config.cacheDirectory],
          }) as const,
      ),
    ],
    get installed() {
      return [...installedPlaces(home), workspaceToolsIn(ctx), ...config.installed]
    },
    async cacheOf(tenant) {
      const whose = tenantCodec.encode(tenant)
      return whose.ok
        ? join(config.cacheDirectory, canonicalDigest(whose.value).slice(7, 23))
        : null
    },
    listening: createListeningReader(),
    isOwn: isOwnProcess,
  }
}

type Undo = () => Promise<unknown>

/** What a sandbox takes, made in this order and taken down in the other. */
async function install(
  ctx: Context,
  config: SandboxConfig,
  undo: Undo[],
): Promise<SandboxStanding> {
  if (process.platform !== 'darwin') return { kind: 'none', why: 'no-way-here' }
  const logger = ctx.logger('execution-sandbox')
  const { capacity, holdMs, connections } = config
  const backend: SandboxBackend = await createSeatbeltBackend({ doors: capacity })
  undo.push(() => backend.close())
  const proof = await backend.prove()
  if (proof.kind !== 'holds') return { kind: 'none', why: 'does-not-hold', found: proof.found }
  const { upstream: setting } = config
  const upstream =
    setting === 'host'
      ? await hostProxy(process.env, process.platform)
      : setting === 'none'
        ? undefined
        : setting
  const proxy: EgressProxy = createEgressProxy({
    ports: { from: config.doorsFrom, count: capacity },
    limits: { holdMs, connections },
    ...(upstream === undefined ? {} : { upstream }),
    diagnose: line => logger.warn(line),
  })
  undo.push(() => proxy.close())
  const record = connectionRecord(config.connectionsDirectory, config.connectionDays, () =>
    /* wall-clock: observation-time -- When a connection was made, for a person who reads it later. */ Date.now(),
  )
  const domain = createHostFilesDomain()
  const provider = createSandboxProvider({
    host: createHostFilesProvider({
      domain,
      stateDirectory: config.stateDirectory,
      diagnose: diagnostic => logger.error(diagnostic),
    }),
    backend,
    proxy,
    capacity,
    record: record.keep,
    machine: machineOf(ctx, config),
  })
  // A terminal whose session is over is closed on such a round; nothing else tells this provider of it.
  const rounds = setInterval(() => void domain.maintain(), config.maintainIntervalMs)
  undo.push(async () => clearInterval(rounds))
  const remove = ctx.executionEnvironment.registerProvider(provider)
  undo.push(async () => {
    await remove()
    await provider.retire()
  })
  return { kind: 'holds' }
}

/** Commands run in a sandbox of the system. Without this row, or where the sandbox does not hold, they run on the host and ask first. */
export const executionSandboxRow = defineRow({
  row: 'execution-sandbox',
  implementation: 'real',
  swap: {
    way: 'restart',
    why: 'whether this machine has a sandbox is settled once, when the server starts',
  },
  manifest: { provides: [], injects: [executionEnvironmentKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'execution-sandbox',
    inject: PROVIDER,
    Config: sandboxConfig,
    apply(ctx: Context, value: unknown) {
      const config = sandboxConfig.parse(value)
      const logger = ctx.logger('execution-sandbox')
      const undo: Undo[] = []
      const standing = install(ctx, config, undo).catch((error: unknown): SandboxStanding => ({
        kind: 'none',
        why: 'does-not-hold',
        found: error instanceof Error ? error.message : 'it threw',
      }))
      recordSandboxStanding(ctx, standing)
      void standing.then(found => {
        if (found.kind === 'holds') logger.info('commands run in a sandbox of the system')
        else
          logger.warn(
            'this computer has no sandbox for commands: %s %s',
            found.why,
            found.found ?? '',
          )
      })
      ctx.effect(
        () => async () => {
          await standing
          for (const step of undo.reverse()) await step().catch(() => undefined)
        },
        'execution-sandbox.down',
      )
    },
  },
})
