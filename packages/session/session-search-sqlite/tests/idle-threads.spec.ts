// @module-tag slow
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionId, SessionRevision, EntryId } from '@omne-harness/session-contract'
import { testingTenant } from '@omne-harness/session-contract/testing'
import { createSqliteHistoryIndex, type SqliteHistoryIndex } from '../src/index.ts'
import { document } from './support.ts'

const live = vi.hoisted(() => ({ threads: 0 }))
vi.mock('node:worker_threads', async original => {
  const real = await original<typeof import('node:worker_threads')>()
  class Counted extends real.Worker {
    constructor(...args: ConstructorParameters<typeof real.Worker>) {
      super(...args)
      live.threads += 1
      this.once('exit', () => {
        live.threads -= 1
      })
    }
  }
  return { ...real, Worker: Counted }
})

const TENANT = testingTenant('org_h1st0ry1d1e000000000000000', 'acc_h1st0ry1d1e000000000000000')
const roots: string[] = []
const indexes: SqliteHistoryIndex[] = []
afterEach(async () => {
  for (const index of indexes.splice(0)) await index.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it('lets both threads leave once nothing is in flight for the idle time, and starts them again for the next call', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'history-index-idle-')))
  roots.push(root)
  const index = createSqliteHistoryIndex({ root, idleMs: 200 })
  indexes.push(index)
  await index.beginRebuild(TENANT, 0)
  await index.adopt(TENANT, 1)
  await index.append({
    tenant: TENANT,
    generation: 1,
    session: 'session-idle' as SessionId,
    through: '1' as SessionRevision,
    at: 1001,
    documents: [
      {
        position: '1' as EntryId,
        revision: '1' as SessionRevision,
        at: 1001,
        document: document('needle'),
      },
    ],
  })
  expect(await index.state(TENANT)).toEqual({ kind: 'ready', generation: 1 })
  expect(live.threads).toBe(2)
  await vi.waitFor(() => expect(live.threads).toBe(0), { timeout: 10_000, interval: 20 })
  expect(await index.state(TENANT)).toEqual({ kind: 'ready', generation: 1 })
  expect(live.threads).toBe(1)
}, 30_000)
