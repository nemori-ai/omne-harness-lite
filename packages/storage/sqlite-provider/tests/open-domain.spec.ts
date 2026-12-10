// The open of a domain as its writer does it, run in this thread: each answer the control side acts on.
import { mkdirSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { notOpened } from '../src/domains.ts'
import { openDomain, type WorkerState } from '../src/worker/domain.ts'
import { ModuleCache } from '../src/worker/modules.ts'
import type { RegistrationSpec, WorkerEnv } from '../src/worker/protocol.ts'
import { domainFile } from './group-support.ts'
import {
  DOMAIN,
  TENANT_A,
  buildMaterials,
  defaultConfig,
  makeWorkspace,
  registration,
  type Built,
  type Workspace,
} from './support.ts'

let workspace: Workspace
let built: Built
const opened: WorkerState[] = []

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
  mkdirSync(dirname(domainFile(workspace)), { recursive: true })
})

afterEach(async () => {
  for (const state of opened.splice(0)) state.db?.close()
  await workspace.remove()
})

function envOf(given: Built, overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  const config = defaultConfig(workspace.storageRoot)
  return {
    file: domainFile(workspace),
    domain: DOMAIN,
    catalog: given.catalog,
    lockWaitMs: 50,
    walAutocheckpointPages: config.walAutocheckpointPages,
    journalSizeLimitBytes: config.journalSizeLimitBytes,
    maxResponseBytes: config.maxResponseBytes,
    maxOperationResponseBytes: config.maxOperationResponseBytes,
    maxDiagnosticBytes: config.maxDiagnosticBytes,
    groupMaxOperations: config.groupMaxOperations,
    groupCollectMs: 0,
    groupMaxInputBytes: config.groupMaxInputBytes,
    groupMaxResponseReservationBytes: config.groupMaxResponseReservationBytes,
    groupMaxExecutionSliceMs: 1000,
    writeSetLingerMs: 0,
    generation: 1,
    statementReadings: false,
    exclusive: false,
    checkpointIntervalMs: 1000,
    checkpointWalBytes: 16777216,
    walReadPauseBytes: 67108864,
    walWriteStopBytes: 134217728,
    closingFlag: new SharedArrayBuffer(4),
    ...overrides,
  }
}

const specOf = (given: Built): RegistrationSpec => {
  const { scope, combinationVersion, manifestDigest, participants } = registration(given)
  return { scope, combinationVersion, manifestDigest, participants }
}

async function open(env: WorkerEnv, create: RegistrationSpec | null) {
  const state: WorkerState = {
    db: null,
    modules: new ModuleCache(),
    writeGeneration: null,
    scope: null,
  }
  opened.push(state)
  return { reply: await openDomain(env, state, create), state }
}

async function created(): Promise<void> {
  const first = await open(envOf(built), specOf(built))
  expect(first.reply.kind).toBe('ready')
  first.state.db?.close()
  first.state.db = null
}

const fileNow = () => {
  const stats = statSync(domainFile(workspace))
  return { dev: Number(stats.dev), ino: Number(stats.ino) }
}

describe('the open of a domain by its writer', () => {
  it('creates the domain in a file that holds none, under the scope it was given, and names the file', async () => {
    const { reply, state } = await open(envOf(built), specOf(built))
    expect(reply).toMatchObject({
      kind: 'ready',
      scope: TENANT_A,
      created: true,
      identity: fileNow(),
    })
    expect(state.writeGeneration).toBe(1)
  })

  it('opens a domain that is there under the scope it is bound to, at the next write generation', async () => {
    await created()
    const { reply, state } = await open(envOf(built), null)
    expect(reply).toMatchObject({
      kind: 'ready',
      scope: TENANT_A,
      created: false,
      identity: fileNow(),
    })
    expect(state.writeGeneration).toBe(2)
  })

  it('answers a file that holds no domain as absent when it was not asked to create one', async () => {
    expect((await open(envOf(built), null)).reply).toEqual({ kind: 'absent' })
  })

  it('quarantines a file that is bound to another domain', async () => {
    await created()
    expect((await open(envOf(built, { domain: 'another-domain' }), null)).reply).toEqual({
      kind: 'quarantined',
      diagnostic: 'binding_domain_mismatch',
    })
  })

  it('quarantines a file whose bound scope cannot be read', async () => {
    await created()
    const other = new DatabaseSync(domainFile(workspace))
    other.exec("update _sql_domain set scope = 'not a scope'")
    other.close()
    expect((await open(envOf(built), null)).reply).toEqual({
      kind: 'quarantined',
      diagnostic: 'binding_scope_invalid',
    })
  })

  it('answers a create that failed with the file it left, so that only that file is removed', async () => {
    const failing = await buildMaterials(workspace, { suffix: '-f', migration: 'throw' })
    const { reply } = await open(envOf(failing), specOf(failing))
    expect(reply).toMatchObject({ kind: 'create_failed', identity: fileNow() })
  })

  it('answers a create whose file cannot be opened without naming any file', async () => {
    const env = envOf(built, { file: `${dirname(domainFile(workspace))}/missing/dir/a.sqlite` })
    expect((await open(env, specOf(built))).reply).toEqual({
      kind: 'create_failed',
      diagnostic: 'open_failed:sqlite_14',
    })
  })

  const readableByAnother = (): boolean => {
    const other = new DatabaseSync(domainFile(workspace), { timeout: 0, readOnly: true })
    try {
      other.prepare('select count(*) from sqlite_master').get()
      return true
    } catch {
      return false
    } finally {
      other.close()
    }
  }

  it('takes the lock of the file for itself only when the assembly asks for it', async () => {
    await created()
    const shared = await open(envOf(built), null)
    expect(readableByAnother()).toBe(true)
    shared.state.db?.close()
    shared.state.db = null
    await open(envOf(built, { exclusive: true }), null)
    expect(readableByAnother()).toBe(false)
  })
})

describe('what the control side answers for an open that left nothing open', () => {
  type Reply = Parameters<typeof notOpened>[0]
  const reply = (kind: string, diagnostic?: string) => ({ kind, diagnostic }) as unknown as Reply

  it('passes absent and unknown on as they are, the reason with the unknown', () => {
    expect(notOpened(reply('absent'))).toEqual({ kind: 'absent' })
    expect(notOpened(reply('unknown', 'the disk went away'))).toEqual({
      kind: 'unknown',
      diagnostic: 'the disk went away',
    })
  })

  it('calls a worker that said ready and then was gone unavailable', () => {
    expect(notOpened(reply('ready'))).toEqual({ kind: 'failed', diagnostic: 'worker_unavailable' })
  })

  it('calls every other reply failed, by the reason the worker gave', () => {
    expect(notOpened(reply('create_failed', 'no space'))).toEqual({
      kind: 'failed',
      diagnostic: 'no space',
    })
    expect(notOpened(reply('failed', 'not a database'))).toEqual({
      kind: 'failed',
      diagnostic: 'not a database',
    })
  })
})
