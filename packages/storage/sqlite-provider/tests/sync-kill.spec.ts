// @module-tag slow
// Starts a second Node process that commits and is killed.
import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  buildMaterials,
  command,
  commitRequest,
  createProvider,
  defaultConfig,
  identity,
  makeWorkspace,
  registration,
  type Built,
  type Provider,
  type Workspace,
} from './support.ts'

const SCRIPT = fileURLToPath(new URL('./fixtures/commit-then-die.ts', import.meta.url))
const COMMITS = 40

let workspace: Workspace
let built: Built
let reopened: Provider | null = null

beforeEach(async () => {
  workspace = await makeWorkspace()
  built = await buildMaterials(workspace)
})

afterEach(async () => {
  await reopened?.control.close({ initiator: 'disposal' }).catch(() => undefined)
  reopened = null
  await workspace.remove()
})

function run(planFile: string): Promise<{ signal: string | null; out: string }> {
  return new Promise(resolve => {
    const child = execFile(process.execPath, [SCRIPT, planFile], (_error, out) =>
      resolve({ signal: child.signalCode, out }),
    )
  })
}

it('a process killed after its commits answered loses none of them, with no sync asked', async () => {
  const commits = Array.from({ length: COMMITS }, (_, index) =>
    commitRequest(built, {
      identity: identity({ operationKey: `k-${String(index)}` }),
      commands: [command('ledger', { note: `n-${String(index)}` })],
    }),
  )
  const planFile = join(workspace.root, 'plan.json')
  await writeFile(
    planFile,
    JSON.stringify({
      config: defaultConfig(workspace.storageRoot),
      catalog: built.catalog,
      registration: registration(built),
      commits,
    }),
  )
  expect(await run(planFile)).toEqual({ signal: 'SIGKILL', out: 'committed\n' })
  reopened = await createProvider(workspace, built)
  const found: string[] = []
  for (const commit of commits) found.push((await reopened.storage.query(commit.identity)).kind)
  expect(found).toEqual(commits.map(() => 'committed'))
})

it('a process killed with an open write set keeps what passed the gate and loses the commits answered after it', async () => {
  const GATED = 25
  // A write set stays open only for a domain that belongs to one owner.
  const OWNER = 'session/tenant-a/one'
  const commits = Array.from({ length: COMMITS }, (_, index) =>
    commitRequest(built, {
      identity: identity({ operationKey: `k-${String(index)}`, transactionDomain: OWNER }),
      commands: [command('ledger', { note: `n-${String(index)}` })],
    }),
  )
  const planFile = join(workspace.root, 'plan.json')
  await writeFile(
    planFile,
    JSON.stringify({
      config: { ...defaultConfig(workspace.storageRoot), writeSetLingerMs: 60_000 },
      catalog: built.catalog,
      registration: registration(built, { transactionDomain: OWNER }),
      commits,
      gateAfter: GATED,
    }),
  )
  expect(await run(planFile)).toEqual({ signal: 'SIGKILL', out: 'committed\n' })
  reopened = await createProvider(workspace, built)
  const found: string[] = []
  for (const commit of commits) found.push((await reopened.storage.query(commit.identity)).kind)
  expect(found).toEqual(commits.map((_, index) => (index < GATED ? 'committed' : 'not_committed')))
})

it('a shared domain kept at a write-set window still loses none of its answered commits', async () => {
  // The tenant domain is read by other owners: its commits go to disk before they are answered.
  const commits = Array.from({ length: COMMITS }, (_, index) =>
    commitRequest(built, {
      identity: identity({ operationKey: `k-${String(index)}` }),
      commands: [command('ledger', { note: `n-${String(index)}` })],
    }),
  )
  const planFile = join(workspace.root, 'plan.json')
  await writeFile(
    planFile,
    JSON.stringify({
      config: { ...defaultConfig(workspace.storageRoot), writeSetLingerMs: 60_000 },
      catalog: built.catalog,
      registration: registration(built),
      commits,
    }),
  )
  expect(await run(planFile)).toEqual({ signal: 'SIGKILL', out: 'committed\n' })
  reopened = await createProvider(workspace, built)
  const found: string[] = []
  for (const commit of commits) found.push((await reopened.storage.query(commit.identity)).kind)
  expect(found).toEqual(commits.map(() => 'committed'))
})
