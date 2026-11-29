import { expect, it } from 'vitest'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { createSqlWorkspaceStore } from '../../src/storage/store.ts'

const BINDING = { combinationVersion: 'v', manifestDigest: 'd' }

function recorded() {
  const shares: unknown[] = []
  const answer = (_request: unknown, options?: { share?: string }) => {
    shares.push(options?.share)
    return Promise.resolve({ kind: 'unknown' })
  }
  const storage = { read: answer, commit: answer } as unknown as SqlStorage
  return { shares, store: createSqlWorkspaceStore({ storage, bind: async () => BINDING }) }
}

it('reads the shared workspace domain on the share of the tenant the read is for', async () => {
  const { shares, store } = recorded()
  await store.state('tenant-a', 'w')
  await store.memberships('tenant-b')
  await store.operation('tenant-a', 'op')
  await store.sourceRevision('tenant-b', 'w')
  await store.adoption('tenant-a', 'key')
  expect(shares).toEqual(['tenant-a', 'tenant-b', 'tenant-a', 'tenant-b', 'tenant-a'])
})

it('commits to the shared workspace domain on the share of the tenant of the command', async () => {
  const { shares, store } = recorded()
  const command = (tenant: string) => ({ tenant, operation: 'op', digest: 'x' }) as never
  await store.register(command('tenant-a'))
  await store.associate(command('tenant-b'))
  await store.dissociate(command('tenant-a'))
  await store.govern(command('tenant-b'))
  await store.destroy(command('tenant-a'))
  await store.adopt(command('tenant-b'))
  expect(shares).toEqual(['tenant-a', 'tenant-b', 'tenant-a', 'tenant-b', 'tenant-a', 'tenant-b'])
})
