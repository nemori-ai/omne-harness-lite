import { expect, it } from 'vitest'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { createSqlWorkspaceStore } from '../../src/storage/store.ts'

const BINDING = { combinationVersion: 'v', manifestDigest: 'd' }

function recorded() {
  const asked: { request: Record<string, unknown>; share: unknown }[] = []
  const answer = (request: Record<string, unknown>, options?: { share?: string }) => {
    asked.push({ request, share: options?.share })
    return Promise.resolve({ kind: 'unknown' })
  }
  const storage = { read: answer, commit: answer } as unknown as SqlStorage
  return { asked, store: createSqlWorkspaceStore({ storage, bind: async () => BINDING }) }
}

it('reads the shared workspace domain on the share of the tenant the read is for', async () => {
  const { asked, store } = recorded()
  await store.state('tenant-a', 'w')
  await store.memberships('tenant-b')
  await store.operation('tenant-a', 'op')
  await store.sourceRevision('tenant-b', 'w')
  await store.adoption('tenant-a', 'key')
  expect(asked.map(one => [one.share, one.request['input']])).toEqual([
    ['tenant-a', { read: 'state', args: ['tenant-a', 'w'] }],
    ['tenant-b', { read: 'memberships', args: ['tenant-b'] }],
    ['tenant-a', { read: 'operation', args: ['tenant-a', 'op'] }],
    ['tenant-b', { read: 'source-revision', args: ['tenant-b', 'w'] }],
    ['tenant-a', { read: 'adoption', args: ['tenant-a', 'key'] }],
  ])
  expect(asked[0]?.request['domain']).toEqual({
    scope: { kind: 'system' },
    transactionDomain: 'system.workspace',
  })
})

it('commits to the shared workspace domain on the share of the tenant of the command', async () => {
  const { asked, store } = recorded()
  const command = (tenant: string) => ({ tenant, operation: 'op', digest: 'x' }) as never
  await store.register(command('tenant-a'))
  await store.associate(command('tenant-b'))
  await store.dissociate(command('tenant-a'))
  await store.govern(command('tenant-b'))
  await store.destroy(command('tenant-a'))
  await store.adopt(command('tenant-b'))
  expect(asked.map(one => one.share)).toEqual([
    'tenant-a',
    'tenant-b',
    'tenant-a',
    'tenant-b',
    'tenant-a',
    'tenant-b',
  ])
  const first = asked[0]?.request
  expect(first).toMatchObject({
    ...BINDING,
    identity: {
      scope: { kind: 'system' },
      transactionDomain: 'system.workspace',
      operation: 'workspace.register',
      protocolVersion: '2',
      recall: 'never',
    },
  })
  const commands = (first?.['commands'] ?? []) as { participant: string; facts: unknown }[]
  expect(commands).toHaveLength(1)
  expect(commands[0]?.facts).toEqual({
    script: 'register',
    command: { tenant: 'tenant-a', operation: 'op', digest: 'x' },
  })
  expect(asked.map(one => (one.request['identity'] as { operation: string }).operation)).toEqual([
    'workspace.register',
    'workspace.associate',
    'workspace.dissociate',
    'workspace.govern',
    'workspace.destroy',
    'workspace.adopt',
  ])
})
