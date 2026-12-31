// One process of a daemon's assembly served in this process: the storage service, and what it leaves alone.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectStorage } from '@omne-harness/sqlite-provider'
import { afterEach, describe, expect, it } from 'vitest'
import { rolePaths } from '../src/local/platform-paths.ts'
import { keptByService } from '../src/rows/session-storage/directory.ts'
import { prepareTenantDirectory } from '../src/rows/session-storage/initialize.ts'
import { STATE_LOCK_FILE } from '../src/state-lock.ts'
import { STATE_STAMP_FILE } from '../src/state-stamp.ts'
import { serveOnce } from './fixtures/serve/harness.ts'
import { freePort, operatorLayer } from './r9/support.ts'
import { RELEASE_TREE_TEST_MS } from './support/readiness.ts'

const memberDir = fileURLToPath(new URL('..', import.meta.url))
const release: unknown = JSON.parse(
  readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
)
const scratches: string[] = []
afterEach(() => {
  for (const base of scratches.splice(0)) rmSync(base, { recursive: true, force: true })
})
async function operator(prepared = false): Promise<unknown> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'serve-role-')))
  scratches.push(base)
  const storageRoot = join(base, 'storage')
  // A daemon prepares the tenant directory before it starts its children; here the test stands in for it.
  if (prepared)
    prepareTenantDirectory({ storageRoot, directoryFile: join(storageRoot, 'tenant-domains.json') })
  return operatorLayer({ storageRoot, port: await freePort() })
}

const TENANT = JSON.stringify({
  organization: `org_${'1'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})

describe('the storage service of an assembly, served as its own process', () => {
  it(
    'answers on its socket, keeps the tenant directory, and takes neither the lock nor the stamp of the state directory',
    async () => {
      const seen: Record<string, unknown> = {}
      const run = await serveOnce({
        distribution: release,
        operator: await operator(true),
        role: 'storage',
        serving: async ({ stateRoot }) => {
          const socket = rolePaths({ stateRoot, role: 'storage' }).socket
          seen['socket'] = existsSync(socket)
          const storage = await connectStorage(socket, {
            holder: { owner: 'worker-1', claims: () => false },
          })
          try {
            seen['owner'] = await storage.ownerOf('tenant-a/session/tenant-a/one')
            seen['held'] = await storage.hold('tenant-a/session/tenant-a/one')
            const directory = keptByService((topic, asking) => storage.ask(topic, asking))
            seen['added'] = await directory.add(TENANT)
            seen['listed'] = await directory.list()
          } finally {
            storage.close()
          }
          seen['lock'] = existsSync(join(stateRoot, STATE_LOCK_FILE))
          seen['stamp'] = existsSync(join(stateRoot, STATE_STAMP_FILE))
          seen['root'] = stateRoot
        },
      })
      expect(run.stderr).toEqual(['serve: stop requested: test: stop'])
      expect(run.result).toMatchObject({ exitCode: 0, accepting: true })
      expect(seen).toMatchObject({
        socket: true,
        owner: null,
        held: { kind: 'opened', epoch: 1 },
        lock: false,
        stamp: false,
      })
      expect(seen['listed']).toEqual(seen['added'])
      expect(seen['listed']).toMatchObject({ kind: 'listed', tenants: [TENANT] })
      const socket = rolePaths({ stateRoot: seen['root'] as string, role: 'storage' }).socket
      expect(existsSync(socket)).toBe(false)
      const rows = run.of('row-state').map(record => record['id'])
      expect(rows).toContain('storage')
      expect(rows).not.toContain('server-entry')
    },
    RELEASE_TREE_TEST_MS,
  )
})

describe('the one process of a state directory', () => {
  it(
    'stamps the directory once it accepts, and serves no storage socket',
    async () => {
      const seen: Record<string, unknown> = {}
      const run = await serveOnce({
        distribution: release,
        operator: await operator(),
        serving: async ({ stateRoot }) => {
          seen['stamp'] = existsSync(join(stateRoot, STATE_STAMP_FILE))
          seen['socket'] = existsSync(rolePaths({ stateRoot, role: 'storage' }).socket)
        },
      })
      expect(run.result).toMatchObject({ exitCode: 0, accepting: true })
      expect(seen).toEqual({ stamp: true, socket: false })
    },
    RELEASE_TREE_TEST_MS,
  )
})
