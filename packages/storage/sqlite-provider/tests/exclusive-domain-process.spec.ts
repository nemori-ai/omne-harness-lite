// @module-tag slow
// The exclusive lock of an owner's domain, seen from another process: held while the holder lives.
import { spawn, type ChildProcess } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { domainFileOf } from '../src/domain-file.ts'
import {
  buildMaterials,
  defaultConfig,
  makeWorkspace,
  registration,
  type Built,
  type Workspace,
} from './support.ts'

const SCRIPT = fileURLToPath(new URL('./fixtures/hold-then-wait.ts', import.meta.url))
const OWNED = 'session/tenant-a/one'

let workspace: Workspace
let built: Built
let holder: ChildProcess | null = null

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
})

afterEach(async () => {
  if (holder !== null && holder.exitCode === null && holder.signalCode === null) await killed()
  holder = null
  await workspace.remove()
})

const fileOf = (): string => domainFileOf(workspace.storageRoot, OWNED)

function probe(): 'open' | 'locked' {
  const other = new DatabaseSync(fileOf(), { timeout: 0, readOnly: true })
  try {
    other.prepare('select count(*) from sqlite_master').get()
    return 'open'
  } catch (error) {
    if (((error as { errcode?: number }).errcode ?? 0) % 256 === 5) return 'locked'
    throw error
  } finally {
    other.close()
  }
}

/** Resolves when the holder next writes this line. */
function said(line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let seen = ''
    const onData = (chunk: Buffer): void => {
      seen += chunk.toString('utf8')
      if (!seen.includes(`${line}\n`)) return
      holder?.stdout?.off('data', onData)
      resolve()
    }
    holder?.stdout?.on('data', onData)
    holder?.once('exit', () => reject(new Error(`the holder left before it said ${line}`)))
  })
}

async function held(): Promise<void> {
  const planFile = join(workspace.root, 'plan.json')
  await writeFile(
    planFile,
    JSON.stringify({
      config: { ...defaultConfig(workspace.storageRoot), exclusiveOwnerDomains: true },
      catalog: built.catalog,
      registration: registration(built, { transactionDomain: OWNED }),
    }),
  )
  holder = spawn(process.execPath, [SCRIPT, planFile], { stdio: ['pipe', 'pipe', 'inherit'] })
  await said('held')
}

function killed(): Promise<void> {
  return new Promise(resolve => {
    holder?.once('exit', () => resolve())
    holder?.kill('SIGKILL')
  })
}

async function strayed(path: string): Promise<void> {
  const done = said('strayed')
  holder?.stdin?.write(`${path}\n`)
  await done
}

it('is locked to another process while the holder lives, and open once the holder is killed', async () => {
  await held()
  expect(probe()).toBe('locked')
  await killed()
  expect(probe()).toBe('open')
})

it('stays locked when the holder opens and closes the log of the domain beside its connection', async () => {
  await held()
  await strayed(`${fileOf()}-wal`)
  expect(probe()).toBe('locked')
})

// The negative control of the one-descriptor rule: the kernel drops every lock a process holds on a
// file when that process closes any descriptor of it, so the holder loses the domain without an error.
it('is lost when the holder itself opens and closes the file of the domain a second time', async () => {
  await held()
  expect(probe()).toBe('locked')
  await strayed(fileOf())
  expect(probe()).toBe('open')
})
