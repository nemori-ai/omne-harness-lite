import { randomBytes } from 'node:crypto'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CallRecord } from '@omne-harness/loop-extension-host-local'
import { connectStorage, leaseKeyOf } from '@omne-harness/sqlite-provider'
import { socketOf } from '../../../src/daemon-supervision.ts'
import { rolePaths } from '../../../src/local/platform-paths.ts'
import { LAB_SLOT_HEADER } from '../../../src/route-request.ts'
import { initializeTenantDirectory } from '../../../src/rows/session-storage/initialize.ts'
import { distributionPath, freePort, killTree, serverBin } from '../../r9/support.ts'
import { externalRowDirectory } from '../../support/external-row.ts'
import {
  keepLabOutput,
  PLACEMENT_WORKERS,
  until,
  type LabDaemon,
} from '../../support/lab-placement.ts'
import { prepareKeychain } from '../../support/temp-keychain.ts'
import { versionDirectory } from '../../support/version-directory.ts'

const APP = fileURLToPath(new URL('../../..', import.meta.url))
const labBin = join(dirname(serverBin), 'lab', 'bin.js')

const BUILD_OPERATOR_SCRIPT = `
import { readFileSync, writeFileSync } from 'node:fs'
import { localServeInputs } from './src/local/serve-local.ts'
const distObj = JSON.parse(readFileSync(process.env.DIST_PATH, 'utf8'))
const local = localServeInputs({
  platform: process.platform,
  env: process.env,
  home: process.env.HOME,
  needOperator: true,
  needStateRoot: true,
  distribution: distObj,
  shutdownDeadlineMs: 10_000,
})
if (local.kind !== 'ready' || local.operator === undefined) {
  process.stderr.write(JSON.stringify(local))
  process.exit(3)
}
const extra = JSON.parse(process.env.VERSION_DIRS)
writeFileSync(process.env.OUT_OPERATOR, JSON.stringify({ ...local.operator, versionDirectories: extra }))
`

const EXT_INPROC_SOURCE = `import { randomUUID } from 'node:crypto'
const done = value => ({ outcome: 'done', value: JSON.parse(JSON.stringify(value)) })
export async function row(kit) {
  const { tenantCodec } = await kit.use('@omne-harness/legal-identity')
  return {
    declaration: {
      row: 'ext-inproc',
      provides: [],
      requires: {
        protocolCalls: 'protocolCalls/2',
        deploymentContributions: 'deploymentContributions/1',
      },
    },
    plugin: {
      name: 'ext-inproc',
      inject: ['protocolCalls', 'deploymentContributions'],
      apply(ctx) {
        const make = caller => {
          const parsed = tenantCodec.parse(caller.tenant)
          if (!parsed.ok) throw new Error('the caller has no tenant')
          const tenant = parsed.value
          const keeping = ctx.protocolCalls.keep({ principal: caller.principal, tenant: caller.tenant })
          return {
            async archive(input) {
              const kept = await keeping
              if (kept.outcome !== 'kept') return done({ outcome: kept.outcome })
              const answer = await ctx.protocolCalls.call({
                protocol: { name: 'session', major: 1 },
                operation: 'archive-session',
                body: { tenant, session: input.target, controlId: input.controlId },
                token: kept.token,
                tenant: caller.tenant,
                id: randomUUID(),
              })
              return done(answer.kind === 'answered' ? { outcome: answer.outcome } : answer)
            },
          }
        }
        const said = { takes: '{ target, controlId }', answers: 'done with what protocolCalls answered' }
        ctx.deploymentContributions.put([{
          point: 'plugin.ports',
          major: 1,
          key: 'inproc',
          digest: 'inproc@ext-inproc',
          item: { make, methods: { archive: said } },
        }])
      },
    },
  }
}
`

const UNMOUNTED_USAGE_ROW = `export function row() {
  return {
    declaration: {
      row: 'usage-access',
      provides: [],
      injects: ['accessRegistry', 'principalIssuer'],
      swap: 'implementation',
    },
    plugin: {
      inject: ['accessRegistry', 'principalIssuer'],
      apply() {},
    },
  }
}
`

const SHIPPED_USAGE_ROW = `export const row = kit => kit.shipped('usage-access')\n`

export const RETIRED_SLOT = 4
export const RETIRED_DOMAIN_HEX = Buffer.from('tenant-retired-slot-4', 'utf8').toString('hex')

export const workerSocketOf = (stateRoot: string, slot: number): string =>
  rolePaths({ stateRoot, role: 'worker', slot }).socket

export type GroupFLabDaemon = LabDaemon &
  Readonly<{
    unmountedUsageDir: string
    shippedUsageDir: string
    retiredStagingFile: string
    retiredLedgerFile: string
  }>

function slotDoor(port: number, slot: number): Promise<Readonly<{ origin: string; door: Server }>> {
  const door = createServer((incoming, outgoing) => {
    const forwarded = request(
      {
        host: '127.0.0.1',
        port,
        path: incoming.url ?? '/',
        method: incoming.method ?? 'GET',
        headers: { ...incoming.headers, [LAB_SLOT_HEADER]: String(slot) },
      },
      answer => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(outgoing)
      },
    )
    forwarded.once('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502)
      outgoing.end()
    })
    outgoing.once('close', () => {
      if (!outgoing.writableFinished) forwarded.destroy()
    })
    incoming.pipe(forwarded)
  })
  return freePort().then(
    own =>
      new Promise(resolve =>
        door.listen(own, '127.0.0.1', () =>
          resolve({ origin: `http://127.0.0.1:${String(own)}`, door }),
        ),
      ),
  )
}

function seedRetiredSlotLeftovers(stateRoot: string): Readonly<{
  retiredStagingFile: string
  retiredLedgerFile: string
}> {
  const retiredStagingFile = join(
    stateRoot,
    'assets',
    RETIRED_DOMAIN_HEX,
    `.staging-${String(RETIRED_SLOT)}`,
    'abandoned-op',
    'files',
    'SKILL.md',
  )
  mkdirSync(dirname(retiredStagingFile), { recursive: true })
  writeFileSync(retiredStagingFile, 'leftover from slot 4\n')

  const retiredLedgerFile = join(
    stateRoot,
    'storage',
    `loop-extension-calls-${String(RETIRED_SLOT)}`,
    'retired.jsonl',
  )
  mkdirSync(dirname(retiredLedgerFile), { recursive: true })
  const record: CallRecord = {
    key: 'retired-slot-4#1',
    tenant: 'retired-tenant',
    passage: 'passage-retired-4',
    ordinal: 1,
    implementation: {
      owner: 'loop-extension',
      name: 'retired-ext',
      revision: '1',
      digest: '0'.repeat(64),
    },
    mode: 'fresh',
    scope: 'scope-retired-4',
    state: 'intended',
    process: null,
    resources: [],
    end: null,
  }
  writeFileSync(retiredLedgerFile, `${JSON.stringify({ at: 'intended', record })}\n`)
  return { retiredStagingFile, retiredLedgerFile }
}

export async function startGroupFLabDaemon(script: unknown): Promise<GroupFLabDaemon> {
  const workers = PLACEMENT_WORKERS
  const root = realpathSync(mkdtempSync(join('/tmp', 'lab-f-gaps-')))
  prepareKeychain(root)
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const started: ChildProcess[] = []
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '',
    HOME: root,
    USERPROFILE: root,
    OMNE_SERVER_HOME: home,
    NO_COLOR: '1',
  }
  const runLab = (args: readonly string[], input?: string) => {
    const child = spawn(process.execPath, [labBin, ...args], {
      cwd: root,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    started.push(child)
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.stdin.on('error', () => {})
    if (input !== undefined) child.stdin.end(input)
    const ended = new Promise<number | null>(resolve => child.on('close', resolve))
    return { child, ended, out: () => stdout, err: () => stderr }
  }

  const extInprocDir = externalRowDirectory(root, { 'row.mjs': EXT_INPROC_SOURCE })
  const versionsParent = join(root, 'versions')
  const unmountedUsageDir = versionDirectory(UNMOUNTED_USAGE_ROW, undefined, versionsParent)
  const shippedUsageDir = versionDirectory(SHIPPED_USAGE_ROW, undefined, versionsParent)

  const scriptFile = join(root, 'script.json')
  writeFileSync(scriptFile, JSON.stringify(script))
  const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as {
    rows: Array<{ id: string; config?: Record<string, unknown> }>
  }
  const distObj = {
    ...bundled,
    profile: 'daemon',
    workers,
    rows: bundled.rows.map(row =>
      row.id === 'work-unit'
        ? { ...row, config: { ...row.config, tickMs: 1000 } }
        : row.id === 'context-compaction'
          ? { ...row, config: { ...row.config, retainPercent: 1 } }
          : row,
    ),
  }
  const distribution = join(root, 'placement.distribution.json')
  writeFileSync(distribution, JSON.stringify(distObj))

  const port = await freePort()
  const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
  const setup = runLab(['setup', '--port', String(port), '--workspace', workspace], `${key}\n`)
  if ((await setup.ended) !== 0) throw new Error(`lab setup failed: ${setup.err()}`)

  const settingsPath = join(home, 'config', 'server.json')
  const settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>
  writeFileSync(
    settingsPath,
    JSON.stringify({
      ...settings,
      externalRows: [{ id: 'ext-inproc', directory: extInprocDir, config: {} }],
    }),
  )

  const operatorFile = join(root, 'placement.operator.json')
  const built = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--input-type=module', '-e', BUILD_OPERATOR_SCRIPT],
    {
      cwd: APP,
      env: {
        ...env,
        DIST_PATH: distribution,
        OUT_OPERATOR: operatorFile,
        VERSION_DIRS: JSON.stringify([unmountedUsageDir, shippedUsageDir]),
      },
    },
  )
  if (built.status !== 0) {
    throw new Error(`localServeInputs failed: ${built.stderr.toString()}`)
  }

  const stateRoot = join(home, 'state')
  initializeTenantDirectory({
    storageRoot: join(stateRoot, 'storage'),
    directoryFile: join(stateRoot, 'storage', 'tenant-domains.json'),
  })
  const { retiredStagingFile, retiredLedgerFile } = seedRetiredSlotLeftovers(stateRoot)

  const serving = runLab([
    'serve',
    '--distribution',
    distribution,
    '--operator',
    operatorFile,
    '--readiness-timeout-ms',
    '300000',
    '--stop-on-stdin-close',
    '--model-script',
    scriptFile,
  ])
  const accepting = (): boolean => {
    if (serving.child.exitCode !== null || serving.child.signalCode !== null) {
      throw new Error(
        `group-f lab daemon exited early (code=${String(serving.child.exitCode)} sig=${String(serving.child.signalCode)}): err=${serving.err().slice(-2000)} out=${serving.out().slice(-2000)}`,
      )
    }
    return serving
      .out()
      .split('\n')
      .some(line => line.includes('"startup-result"') && line.includes('"accepting":true'))
  }
  try {
    await until(accepting, 'the group-f lab daemon to accept', 300_000)
  } catch (error) {
    for (const child of started) killTree(child)
    rmSync(root, { recursive: true, force: true })
    throw error
  }

  const doors = new Map<number, Readonly<{ origin: string; door: Server }>>()
  for (let slot = 1; slot <= workers; slot += 1) doors.set(slot, await slotDoor(port, slot))
  type Storage = Awaited<ReturnType<typeof connectStorage>>
  let storage: Storage | undefined
  const ledger = async (): Promise<Storage> =>
    (storage ??= await connectStorage(socketOf(stateRoot, { role: 'storage' })))

  return {
    root,
    stateRoot,
    origin: `http://127.0.0.1:${String(port)}`,
    slots: [...doors.keys()],
    unmountedUsageDir,
    shippedUsageDir,
    retiredStagingFile,
    retiredLedgerFile,
    at: slot => {
      const door = doors.get(slot)
      if (door === undefined) throw new Error(`no slot ${String(slot)} in this lab daemon`)
      return door.origin
    },
    holderOf: async (tenant, domain) => {
      try {
        const held = await (await ledger()).ownerOf(leaseKeyOf({ kind: 'tenant', tenant }, domain))
        return held?.live === true ? held.owner : undefined
      } catch {
        storage?.close()
        storage = undefined
        const held = await (await ledger()).ownerOf(leaseKeyOf({ kind: 'tenant', tenant }, domain))
        return held?.live === true ? held.owner : undefined
      }
    },
    out: serving.out,
    err: serving.err,
    stop: async () => {
      storage?.close()
      for (const { door } of doors.values()) door.close()
      serving.child.stdin.end()
      const code = await Promise.race([
        serving.ended,
        new Promise<null>(resolve => setTimeout(() => resolve(null), 30_000)),
      ])
      for (const child of started) killTree(child)
      keepLabOutput(root, serving.out(), serving.err())
      rmSync(root, { recursive: true, force: true })
      return code
    },
  }
}
