import { expect, it } from 'vitest'
import {
  accountCodec,
  organizationCodec,
  tenant,
  workspaceCodec,
  type WorkspaceId,
} from '@omne-harness/legal-identity'
import type { ToolCallId, ToolFileTouch } from '@omne-harness/tool-contract'
import type { ChangeRecorded, MadeChange } from '@omne-harness/workspace-contract'
import {
  changeKeepMsOf,
  DEFAULT_CHANGE_KEEP_MS,
  workspaceChangeKeepingSettings,
} from '@omne-harness/workspace-local'
import type { SessionScopeOwnershipSource } from '../../../src/entry/session-scope-source.ts'
import { settingReader } from '../../../src/rows/workspace/setting-reader.ts'
import { canonicalDigest, type OwedFileChanges } from '@omne-harness/tool'
import { keepToolChanges } from '../../../src/rows/workspace/tool-changes.ts'

const otherAccount = accountCodec.parse(`acc_${'2'.repeat(26)}`)
const organization = organizationCodec.parse(`org_${'1'.repeat(26)}`)
const account = accountCodec.parse(`acc_${'1'.repeat(26)}`)
if (!organization.ok || !account.ok || !otherAccount.ok)
  throw new Error('fixture identity did not parse')
const tenantA = tenant(organization.value, account.value)

const DAY = 24 * 60 * 60 * 1_000
const call = 'call-1' as ToolCallId
const digest = `sha256:${'a'.repeat(64)}` as const
const workspace = workspaceCodec.parse('wsp_00000000000000000000000001')

const WORKSPACE = 'wsp_00000000000000000000000001'
const [ONE, TWO] = [1, 2].map(n => `wsi_${String(n).padStart(26, '0')}`) as [string, string]
const idIn = (instance: string) => `call:${canonicalDigest([call, instance])}`
const removed = (atMs = 1) =>
  ({ kind: 'removed', atMs, path: 'c', isDirectory: false, before: null }) as const
const read = { kind: 'read', atMs: 9, path: 'a', version: digest, stamp: null } as const
const filesIn = (instance: string, ...files: readonly ToolFileTouch[]) => ({
  workspace: WORKSPACE,
  instance,
  files,
})
const pinnedIn = (instance: string) => ({
  id: { name: 'WorkspaceId', text: WORKSPACE } as unknown as WorkspaceId,
  instance,
})
const owed = {
  tenant: tenantA,
  call,
  operation: 'ended',
  request: { requesterScope: { ref: 'scope-1' } },
  touches: { instances: [], isWhole: true },
} as unknown as OwedFileChanges

type Owner = Awaited<ReturnType<SessionScopeOwnershipSource['lookup']>>
type World = Readonly<{
  answer?: ChangeRecorded
  isNoted?: boolean
  owner?: Owner
  isThere?: boolean
}>
const bound = (of = tenantA) =>
  ({ kind: 'bound', tenant: of, session: 'session-1', generation: '1' }) as Owner

function world({
  answer = { kind: 'recorded', position: 1 },
  isNoted = true,
  owner = bound(),
  isThere = true,
}: World = {}) {
  const recorded: { of: unknown; at: unknown; change: MadeChange }[] = []
  const missed: unknown[] = []
  const warned: string[] = []
  const keeper = keepToolChanges({
    changes: () =>
      isThere
        ? {
            async record(of, at, change) {
              recorded.push({ of, at, change })
              return answer
            },
            async missed(of, { instance }, otherwise) {
              missed.push([of, instance, otherwise])
              return isNoted
            },
          }
        : undefined,
    owners: () => ({ lookup: async () => owner }),
    authorWaitMs: 1_000,
    warn: line => void warned.push(line),
  })
  return { keeper, recorded, missed, warned }
}

it('records what a call changed in one instance, by the call, for its tenant, under the session that made it and when', async () => {
  const stamp = null
  const lines = { places: [], more: 1 }
  const files = [
    { kind: 'written', atMs: 2, path: 'a', before: 'absent', version: digest, stamp, lines },
    { kind: 'moved', atMs: 3, from: 'a', path: 'b', isDirectory: false, stamp },
    { kind: 'removed', atMs: 1, path: 'c', isDirectory: true, before: null },
    read,
  ] as const
  const { keeper, recorded, missed } = world()
  expect(await keeper.changed(owed, filesIn(ONE, ...files), 0)).toBeNull()
  expect(recorded).toEqual([
    {
      of: tenantA,
      at: { workspace: workspace.ok ? workspace.value : null, instance: ONE },
      change: {
        id: idIn(ONE),
        atMs: 3,
        by: { reference: 'session:session-1', name: 'agent' },
        files: [
          { kind: 'written', path: 'a', before: 'absent', after: digest, lines },
          { kind: 'moved', from: 'a', path: 'b' },
          { kind: 'removed', path: 'c', before: null },
        ],
      },
    },
  ])
  expect(missed).toEqual([])
})

it('names each instance of one call by itself, and the same one the same way again', async () => {
  const { keeper, recorded } = world()
  for (const instance of [ONE, TWO, ONE])
    await keeper.changed(owed, filesIn(instance, removed()), 0)
  expect(recorded.map(({ change }) => change.id)).toEqual([idIn(ONE), idIn(TWO), idIn(ONE)])
  expect(idIn(ONE)).not.toBe(idIn(TWO))
})

it.each([
  ['no session holds the scope any more', { kind: 'unknown' }],
  ['the session is bound to no tenant', { kind: 'unbound' }],
  ['the session is another tenant’s', bound(tenant(organization.value, otherAccount.value))],
] as const)('names the call itself when %s', async (_, owner) => {
  const { keeper, recorded } = world({ owner })
  expect(await keeper.changed(owed, filesIn(ONE, removed()), 0)).toBeNull()
  expect(recorded[0]?.change.by.reference).toBe('call:call-1')
})

it.each<[string, World]>([
  ['the owner of the record is not there', { isThere: false }],
  ['the record cannot be written now', { answer: { kind: 'unavailable', diagnostic: 'store' } }],
  ['whose the scope is cannot be read', { owner: { kind: 'unavailable' } }],
])('answers why, and says of nothing that it is missing, while %s', async (_, given) => {
  const { keeper, missed } = world(given)
  expect(await keeper.changed(owed, filesIn(ONE, removed()), 0)).toEqual(expect.any(String))
  expect(missed).toEqual([])
})

it('names the call itself, and says that something is missing, once it was asked long enough whose the scope is', async () => {
  const { keeper, recorded, missed, warned } = world({ owner: { kind: 'unavailable' } })
  expect(await keeper.changed(owed, filesIn(ONE, removed()), 999)).toEqual(expect.any(String))
  expect([recorded, missed, warned]).toEqual([[], [], []])
  expect(await keeper.changed(owed, filesIn(ONE, removed()), 1_000)).toBeNull()
  expect(recorded[0]?.change.by.reference).toBe('call:call-1')
  expect(missed).toEqual([[tenantA, ONE, 'told-again']])
  expect(warned).toEqual([expect.stringContaining('without the session')])
})

it('says that one is missing, and why, of a change that will never be recorded', async () => {
  const answer = { kind: 'refused', reason: 'bad-request' } as const
  const { keeper, missed, warned } = world({ answer })
  expect(await keeper.changed(owed, filesIn(ONE, removed()), 0)).toBeNull()
  expect(missed).toEqual([[tenantA, ONE, 'told-again']])
  expect(warned).toEqual([expect.stringContaining('bad-request')])
  const unnoted = world({ answer, isNoted: false })
  expect(await unnoted.keeper.changed(owed, filesIn(ONE, removed()), 0)).toEqual(expect.any(String))
})

it('says that something is missing in an instance, once that is noted', async () => {
  const { keeper, missed } = world()
  expect(await keeper.missed(owed, pinnedIn(TWO))).toBeNull()
  expect(missed).toEqual([[tenantA, TWO, 'told-again']])
  expect(await world({ isNoted: false }).keeper.missed(owed, pinnedIn(TWO))).toEqual(
    expect.any(String),
  )
  expect(await world({ isThere: false }).keeper.missed(owed, pinnedIn(TWO))).toEqual(
    expect.any(String),
  )
})

it('says so of what names no instance, and does not hold the call for it', async () => {
  const { keeper, recorded, missed, warned } = world()
  expect(await keeper.changed(owed, filesIn('nope', removed()), 0)).toBeNull()
  expect(await keeper.missed(owed, pinnedIn('nope'))).toBeNull()
  expect([recorded, missed, warned.length]).toEqual([[], [], 2])
})

it('keeps the changes for as long as by default where the setting cannot be read', async () => {
  type Settings = Parameters<typeof settingReader>[0]
  const reader = (settings: Settings) =>
    settingReader(settings, workspaceChangeKeepingSettings, changeKeepMsOf, DEFAULT_CHANGE_KEEP_MS)
  expect(await reader(() => undefined)(tenantA)).toBe(14 * DAY)
  const broken = { bindingOf: () => ({}), read: () => Promise.reject(new Error('down')) }
  expect(await reader(() => broken as never)(tenantA)).toBe(14 * DAY)
})
