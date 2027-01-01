import assert from 'node:assert/strict'
import type {
  InstanceId,
  Json,
  RelativePath,
  RulesReach,
  TypeName,
} from '@omne-harness/workspace-contract'
import type { ChangesQuery, WorkspaceStore } from '../store.ts'
import type { RelationCommand } from '../transactions/governance.ts'
import type { AssociateCommand } from '../transactions/instances.ts'
import type { RegisterCommand } from '../transactions/register.ts'
import type { RecordChangeCommand } from '../transactions/changes.ts'
import type { AdoptCommand } from '../transactions/sources.ts'

export type StoreConformanceCase = Readonly<{
  name: string
  run(make: () => Promise<WorkspaceStore>): Promise<void>
}>

const instance = (name: string) => `wsi_${name.padStart(26, '0')}` as InstanceId
const MATERIAL: Json = { scope: { root: '/a' }, list: [1, 'two', null, true], nested: { deep: {} } }

const register = (over: Partial<RegisterCommand> = {}): RegisterCommand => ({
  tenant: 'alice',
  operation: 'r1',
  digest: 'd-r1',
  workspace: 'wsp_1',
  instance: instance('1'),
  type: 'plain' as TypeName,
  node: 'node-1',
  occupancy: '/a',
  address: '/a',
  material: MATERIAL,
  ...over,
})

const second = (over: Partial<RegisterCommand> = {}): RegisterCommand =>
  register({
    operation: 'r2',
    digest: 'd-r2',
    workspace: 'wsp_2',
    instance: instance('2'),
    occupancy: '/b',
    address: '/b',
    ...over,
  })

const associate = (over: Partial<AssociateCommand> = {}): AssociateCommand => ({
  tenant: 'alice',
  operation: 'a1',
  digest: 'd-a1',
  workspace: 'wsp_1',
  instance: instance('3'),
  node: 'node-1',
  occupancy: '/c',
  address: '/c',
  material: { scope: { root: '/c' } },
  revision: 1,
  ...over,
})

const committed = <T>(answer: { kind: string; value?: T }): T => {
  assert.equal(answer.kind, 'committed', JSON.stringify(answer))
  return answer.value as T
}
const read = <T>(answer: { kind: string; value?: T }): T => {
  assert.equal(answer.kind, 'read', JSON.stringify(answer))
  return answer.value as T
}

const lamp = (version: string) => ({
  category: 'gadget',
  namespace: 'gadgets',
  name: 'lamp',
  root: 'shared' as const,
  version,
  entries: [{ path: 'MAIN.md', bytes: 2, digest: `f:${version}` }],
})

/** Alice adopts the sources of wsp_1 for a key: the packages read, or a reason to keep the last. */
const adopt = (
  key: string,
  read: AdoptCommand['read'],
  over: Partial<AdoptCommand> = {},
): AdoptCommand => ({
  tenant: 'alice',
  workspace: 'wsp_1',
  key,
  instance: instance('1'),
  read,
  ...over,
})

/** Alice changes a file of the instance of wsp_1; it is kept for 100. */
const changed = (id: string, over: Partial<RecordChangeCommand> = {}): RecordChangeCommand => ({
  tenant: 'alice',
  id,
  workspace: 'wsp_1',
  instance: instance('1'),
  atMs: 1_000,
  expiresAtMs: 1_100,
  by: { reference: `r-${id}`, name: '你' },
  files: [
    {
      kind: 'written',
      path: `${id}.ts` as RelativePath,
      before: 'absent',
      after: `sha256:${id}`,
      lines: { places: [], more: 2 },
    },
  ],
  overwritten: null,
  leftover: null,
  ...over,
})
const changesOf = async (store: WorkspaceStore, over: Partial<ChangesQuery> = {}) => {
  const query = { instance: instance('1'), after: 0, limit: 10, atMs: 1_000, ...over }
  const { changes, ...head } = read(await store.changes(query))
  return { ids: changes.map(({ id, position }) => `${id}@${position}`), ...head }
}
const at = (position: number, beside: InstanceId | null = null) => ({
  kind: 'recorded',
  position,
  beside,
})

const DONE = { kind: 'done', value: null, changed: true }
const SAME = { kind: 'done', value: null, changed: false }
const DENIED = { kind: 'not-permitted' }

/** A change to a relation of wsp_1 by alice, on bob unless said otherwise. */
const change = (
  operation: string,
  kind: RelationCommand['change'],
  over: Partial<RelationCommand> = {},
): RelationCommand => ({
  tenant: 'alice',
  digest: `d-${operation}`,
  workspace: 'wsp_1',
  target: 'bob',
  ...over,
  operation,
  change: kind,
})
const destroy = (operation: string, tenant = 'alice', workspace = 'wsp_1') => ({
  tenant,
  operation,
  digest: `d-${operation}`,
  workspace,
})

/** What every implementation of the repository does the same way. */
export const storeConformanceCases: readonly StoreConformanceCase[] = [
  {
    name: 'a registration is read back whole by its owner',
    async run(make) {
      const store = await make()
      assert.deepEqual(committed(await store.register(register())), {
        kind: 'done',
        value: { workspace: 'wsp_1', instance: instance('1'), type: 'plain' },
        changed: true,
      })
      assert.deepEqual(read(await store.state('alice', 'wsp_1')), {
        workspace: { workspace: 'wsp_1', type: 'plain', revision: 1 },
        relation: { role: 'owner' },
        rules: 'own-files',
        instances: [
          {
            instance: instance('1'),
            workspace: 'wsp_1',
            node: 'node-1',
            occupancy: '/a',
            address: '/a',
            material: MATERIAL,
            state: 'active',
          },
        ],
        copies: [],
      })
    },
  },
  {
    name: 'a tenant without a relation reads nothing: not the workspace, not its place in a list',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      assert.equal(read(await store.state('bob', 'wsp_1')), null)
      assert.equal(read(await store.state('alice', 'wsp_none')), null)
      assert.deepEqual(read(await store.memberships('bob')), [])
      assert.equal(read(await store.operation('bob', 'r1')), null)
    },
  },
  {
    name: 'memberships are the workspaces of that tenant, in the order of their identities',
    async run(make) {
      const store = await make()
      committed(await store.register(second()))
      committed(await store.register(register()))
      committed(
        await store.register(
          second({
            tenant: 'bob',
            operation: 'r3',
            workspace: 'wsp_3',
            instance: instance('9'),
            occupancy: '/z',
          }),
        ),
      )
      assert.deepEqual(
        read(await store.memberships('alice')).map(found => [
          found.workspace.workspace,
          found.relation.role,
        ]),
        [
          ['wsp_1', 'owner'],
          ['wsp_2', 'owner'],
        ],
      )
    },
  },
  {
    name: 'a position holds one active instance of a node, whoever asks',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      for (const tenant of ['alice', 'bob'])
        assert.deepEqual(committed(await store.register(second({ tenant, occupancy: '/a' }))), {
          kind: 'not-performed',
          reason: 'occupied',
        })
      assert.equal(read(await store.state('alice', 'wsp_2')), null)
      assert.equal(
        committed(await store.register(second({ occupancy: '/a', node: 'node-2' }))).kind,
        'done',
      )
    },
  },
  {
    name: 'an operation is done once: recalled with the same digest, a conflict with another',
    async run(make) {
      const store = await make()
      const first = committed(await store.register(register()))
      const again = committed(
        await store.register(register({ workspace: 'wsp_9', instance: instance('9') })),
      )
      assert.deepEqual(again, { ...first, changed: false })
      assert.deepEqual(committed(await store.register(register({ digest: 'other' }))), {
        kind: 'conflict',
      })
      assert.deepEqual(read(await store.memberships('alice')).length, 1)
      assert.deepEqual(read(await store.operation('alice', 'r1')), {
        tenant: 'alice',
        operation: 'r1',
        kind: 'register',
        digest: 'd-r1',
        value: { workspace: 'wsp_1', instance: instance('1'), type: 'plain' },
      })
    },
  },
  {
    name: 'an association is decided at a revision and moves it on',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      assert.deepEqual(committed(await store.associate(associate({ revision: 7 }))), {
        kind: 'stale',
      })
      assert.deepEqual(committed(await store.associate(associate({ tenant: 'bob' }))), {
        kind: 'not-permitted',
      })
      assert.deepEqual(committed(await store.associate(associate())), {
        kind: 'done',
        value: { instance: instance('3') },
        changed: true,
      })
      const state = read(await store.state('alice', 'wsp_1'))
      assert.equal(state?.workspace.revision, 2)
      assert.deepEqual(
        state?.instances.map(record => record.instance),
        [instance('1'), instance('3')],
      )
    },
  },
  {
    name: 'a dissociated instance is no longer among the instances and frees its position',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      const command = {
        tenant: 'alice',
        operation: 'd1',
        digest: 'd-d1',
        workspace: 'wsp_1',
        instance: instance('1'),
      }
      assert.deepEqual(committed(await store.dissociate(command)), {
        kind: 'done',
        value: null,
        changed: true,
      })
      const state = read(await store.state('alice', 'wsp_1'))
      assert.deepEqual(state?.instances, [])
      assert.equal(state?.workspace.revision, 2)
      assert.equal(committed(await store.register(second({ occupancy: '/a' }))).kind, 'done')
      assert.deepEqual(
        committed(await store.dissociate({ ...command, operation: 'd2', digest: 'd-d2' })),
        {
          kind: 'done',
          value: null,
          changed: false,
        },
      )
      assert.equal(read(await store.state('alice', 'wsp_1'))?.workspace.revision, 2)
    },
  },
  {
    name: 'granting participation relates the target, counts for it alone, and is done once',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      assert.equal(read(await store.sourceRevision('alice', 'wsp_1')), 1)
      assert.equal(read(await store.sourceRevision('bob', 'wsp_1')), 0)
      const grant = change('g1', 'grant-participation')
      assert.deepEqual(committed(await store.govern(grant)), DONE)
      assert.deepEqual(read(await store.state('bob', 'wsp_1'))?.relation, {
        role: 'participant',
        superAdmin: false,
      })
      assert.equal(read(await store.state('bob', 'wsp_1'))?.workspace.revision, 2)
      assert.equal(read(await store.sourceRevision('bob', 'wsp_1')), 1)
      assert.equal(read(await store.sourceRevision('alice', 'wsp_1')), 1)
      assert.equal(read(await store.sourceRevision('carol', 'wsp_1')), 0)
      assert.deepEqual(committed(await store.govern(grant)), SAME)
      assert.deepEqual(committed(await store.govern(change('g2', 'grant-participation'))), SAME)
      assert.equal(read(await store.sourceRevision('bob', 'wsp_1')), 1)
      assert.equal(read(await store.state('bob', 'wsp_1'))?.workspace.revision, 2)
      assert.equal(read(await store.operation('alice', 'g1'))?.kind, 'grant-participation')
      assert.deepEqual(committed(await store.govern({ ...grant, change: 'remove' })), {
        kind: 'conflict',
      })
    },
  },
  {
    name: 'a relation changes as the policy decides: super-admin given and taken, a participant removed, one that leaves',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      committed(await store.govern(change('g1', 'grant-participation')))
      committed(await store.govern(change('g2', 'grant-participation', { target: 'carol' })))
      assert.deepEqual(committed(await store.govern(change('a1', 'grant-admin'))), DONE)
      assert.deepEqual(read(await store.state('bob', 'wsp_1'))?.relation, {
        role: 'participant',
        superAdmin: true,
      })
      const byBob = { tenant: 'bob', target: 'carol' }
      assert.deepEqual(committed(await store.govern(change('b1', 'grant-admin', byBob))), DENIED)
      assert.deepEqual(committed(await store.govern(change('b2', 'remove', byBob))), DONE)
      assert.equal(read(await store.state('carol', 'wsp_1')), null)
      assert.deepEqual(read(await store.memberships('carol')), [])
      assert.equal(read(await store.sourceRevision('carol', 'wsp_1')), 2)
      assert.deepEqual(committed(await store.govern(change('a2', 'revoke-admin'))), DONE)
      assert.deepEqual(read(await store.state('bob', 'wsp_1'))?.relation, {
        role: 'participant',
        superAdmin: false,
      })
      const leaving = change('b3', 'leave', { tenant: 'bob', target: 'alice' })
      assert.deepEqual(committed(await store.govern(leaving)), DONE)
      assert.equal(read(await store.state('bob', 'wsp_1')), null)
      assert.deepEqual(read(await store.state('alice', 'wsp_1'))?.relation, { role: 'owner' })
      assert.equal(read(await store.sourceRevision('bob', 'wsp_1')), 4)
      assert.equal(read(await store.sourceRevision('alice', 'wsp_1')), 1)
    },
  },
  {
    name: 'what the policy refuses changes nothing, and a workspace that is not there is refused the same way',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      const stranger = { tenant: 'mallory', target: 'mallory' }
      for (const answer of [
        await store.govern(change('m1', 'grant-participation', stranger)),
        await store.govern(change('m2', 'grant-participation', { workspace: 'wsp_none' })),
        await store.govern(change('m3', 'remove', { target: 'alice' })),
        await store.govern(change('m4', 'leave')),
        await store.destroy(destroy('m5', 'mallory')),
        await store.destroy(destroy('m6', 'alice', 'wsp_none')),
      ])
        assert.deepEqual(committed(answer), DENIED)
      assert.deepEqual(committed(await store.govern(change('m7', 'grant-admin'))), {
        kind: 'not-performed',
        reason: 'not-a-participant',
      })
      assert.equal(read(await store.state('mallory', 'wsp_1')), null)
      assert.equal(read(await store.state('alice', 'wsp_1'))?.workspace.revision, 1)
      assert.equal(read(await store.operation('alice', 'm7')), null)
      assert.equal(read(await store.sourceRevision('bob', 'wsp_1')), 0)
    },
  },
  {
    name: 'a tenant says how far the rules of a workspace reach for it alone, and it holds as long as its relation',
    async run(make) {
      const store = await make()
      const reach = (operation: string, tenant: string, rules: RulesReach = 'everywhere') =>
        store.setRulesReach({
          tenant,
          operation,
          digest: `${operation}:${rules}`,
          workspace: 'wsp_1',
          rules,
        })
      const rulesOf = async (tenant: string) => read(await store.state(tenant, 'wsp_1'))?.rules
      committed(await store.register(register()))
      assert.equal(await rulesOf('alice'), 'own-files')
      assert.deepEqual(committed(await reach('r0', 'bob')), DENIED)
      committed(await store.govern(change('g1', 'grant-participation')))
      assert.deepEqual(committed(await reach('r1', 'bob')), DONE)
      assert.equal(await rulesOf('bob'), 'everywhere')
      assert.equal(await rulesOf('alice'), 'own-files')
      assert.deepEqual(
        read(await store.memberships('bob')).map(({ rules }) => rules),
        ['everywhere'],
      )
      assert.deepEqual(committed(await reach('r1', 'bob')), { ...DONE, changed: false })
      assert.deepEqual(committed(await reach('r1', 'bob', 'own-files')), { kind: 'conflict' })
      assert.deepEqual(committed(await reach('r2', 'bob')), { ...DONE, changed: false })
      committed(await store.govern(change('g2', 'grant-admin')))
      assert.equal(await rulesOf('bob'), 'everywhere')
      assert.equal(read(await store.sourceRevision('bob', 'wsp_1')), 2)
      committed(await store.govern(change('g3', 'remove')))
      committed(await store.govern(change('g4', 'grant-participation')))
      assert.equal(await rulesOf('bob'), 'own-files')
      committed(await reach('r3', 'bob'))
      assert.deepEqual(committed(await reach('r4', 'bob', 'own-files')), DONE)
      assert.equal(await rulesOf('bob'), 'own-files')
    },
  },
  {
    name: 'destroying ends every relation and every association in one commit, counts for each tenant, and is done once',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      committed(await store.register(second()))
      committed(await store.govern(change('g1', 'grant-participation')))
      committed(await store.associate(associate({ revision: 2 })))
      assert.deepEqual(committed(await store.destroy(destroy('x1'))), DONE)
      assert.equal(read(await store.state('alice', 'wsp_1')), null)
      assert.equal(read(await store.state('bob', 'wsp_1')), null)
      assert.deepEqual(
        read(await store.memberships('alice')).map(found => found.workspace.workspace),
        ['wsp_2'],
      )
      assert.equal(read(await store.sourceRevision('alice', 'wsp_1')), 2)
      assert.equal(read(await store.sourceRevision('bob', 'wsp_1')), 2)
      assert.equal(read(await store.sourceRevision('alice', 'wsp_2')), 1)
      assert.equal(read(await store.state('alice', 'wsp_2'))?.instances.length, 1)
      assert.deepEqual(committed(await store.destroy(destroy('x1'))), SAME)
      assert.deepEqual(committed(await store.destroy(destroy('x2'))), DENIED)
      assert.equal(read(await store.operation('alice', 'x1'))?.kind, 'destroy')
      const first = register({
        operation: 'r9',
        digest: 'd-r9',
        workspace: 'wsp_9',
        instance: instance('9'),
      })
      assert.equal(committed(await store.register(first)).kind, 'done')
      const freed = second({
        operation: 'r8',
        digest: 'd-r8',
        workspace: 'wsp_8',
        instance: instance('8'),
        occupancy: '/c',
        address: '/c',
      })
      assert.equal(committed(await store.register(freed)).kind, 'done')
    },
  },
  {
    name: 'an adoption records a reading under its key, and the key keeps it',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      assert.deepEqual(read(await store.adoption('alice', 'k1')), null)
      const first = committed(
        await store.adopt(adopt('k1', { kind: 'read', packages: [lamp('v1')] })),
      )
      assert.equal(first.kind, 'adopted')
      assert.equal(read(await store.sourceRevision('alice', 'wsp_1')), 2)
      const again = committed(
        await store.adopt(adopt('k1', { kind: 'read', packages: [lamp('v2')] })),
      )
      assert.deepEqual(again, first)
      assert.equal(read(await store.sourceRevision('alice', 'wsp_1')), 2)
      const stored = read(await store.adoption('alice', 'k1'))
      assert.deepEqual(stored, {
        adoption: (first as { adoption: unknown }).adoption,
        reading: (first as { reading: unknown }).reading,
      })
      assert.deepEqual(stored?.reading?.packages, [lamp('v1')])
      assert.deepEqual(stored?.adoption, {
        workspace: 'wsp_1',
        tenant: 'alice',
        key: 'k1',
        instance: instance('1'),
        revision: 2,
        fresh: true,
        reason: null,
      })
    },
  },
  {
    name: 'a reading like the last one is not recorded again; a kept one points at the last, or at none',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      const none = committed(await store.adopt(adopt('k0', { kind: 'kept', reason: 'gone' })))
      assert.deepEqual(none, {
        kind: 'adopted',
        adoption: {
          workspace: 'wsp_1',
          tenant: 'alice',
          key: 'k0',
          instance: instance('1'),
          revision: 0,
          fresh: false,
          reason: 'gone',
        },
        reading: null,
      })
      // What a kept key reads back is what it was given: not fresh, with its reason.
      assert.deepEqual(read(await store.adoption('alice', 'k0')), {
        adoption: (none as { adoption: unknown }).adoption,
        reading: null,
      })
      committed(await store.adopt(adopt('k1', { kind: 'read', packages: [lamp('v1')] })))
      const same = committed(
        await store.adopt(adopt('k2', { kind: 'read', packages: [lamp('v1')] })),
      )
      assert.equal((same as { adoption: { revision: number } }).adoption.revision, 2)
      assert.equal(read(await store.sourceRevision('alice', 'wsp_1')), 2)
      const kept = committed(await store.adopt(adopt('k3', { kind: 'kept', reason: 'busy' })))
      assert.equal((kept as { adoption: { revision: number } }).adoption.revision, 2)
      assert.deepEqual((kept as { reading: { packages: unknown } }).reading.packages, [lamp('v1')])
      committed(await store.adopt(adopt('k4', { kind: 'read', packages: [lamp('v2')] })))
      assert.equal(read(await store.sourceRevision('alice', 'wsp_1')), 3)
    },
  },
  {
    name: 'a tenant with no relation adopts nothing, and tenants keep apart',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      assert.deepEqual(
        committed(
          await store.adopt(adopt('k1', { kind: 'read', packages: [] }, { tenant: 'bob' })),
        ),
        DENIED,
      )
      assert.equal(read(await store.adoption('bob', 'k1')), null)
      committed(await store.adopt(adopt('k1', { kind: 'read', packages: [lamp('v1')] })))
      assert.equal(read(await store.adoption('bob', 'k1')), null)
    },
  },
  {
    name: "a key is the tenant's own: given again with another workspace, it answers the first",
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      committed(await store.register(second()))
      const first = committed(
        await store.adopt(adopt('k1', { kind: 'read', packages: [lamp('v1')] })),
      )
      const other = { workspace: 'wsp_2', instance: instance('2') }
      const again = committed(
        await store.adopt(adopt('k1', { kind: 'read', packages: [lamp('v2')] }, other)),
      )
      assert.deepEqual(again, first)
      assert.equal(read(await store.adoption('alice', 'k1'))?.adoption.workspace, 'wsp_1')
      assert.equal(read(await store.sourceRevision('alice', 'wsp_2')), 1)
    },
  },
  {
    name: 'the changes of an instance are kept whole, at positions of its own, and read on from any',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      committed(await store.register(second()))
      const other = { workspace: 'wsp_2', instance: instance('2') }
      assert.deepEqual(committed(await store.recordChange(changed('a'))), at(1))
      assert.deepEqual(committed(await store.recordChange(changed('b', other))), at(1))
      assert.deepEqual(
        committed(await store.recordChange(changed('c', { tenant: 'bob', atMs: 1_001 }))),
        at(2),
      )
      const { workspace: _, ...kept } = changed('a')
      assert.deepEqual(
        read(await store.changes({ instance: instance('1'), after: 0, limit: 1, atMs: 1_000 })),
        { changes: [{ ...kept, position: 1 }], position: 1, latest: 2, forgotten: 0 },
      )
      const from = async (atMs: number, of = '1') =>
        read(await store.changesFrom(instance(of), atMs))
      assert.deepEqual([await from(0), await from(1_000), await from(1_001)], [0, 0, 1])
      assert.deepEqual([await from(1_002), await from(0, '2'), await from(0, '9')], [2, 0, 0])
      const none = { position: 2, latest: 2, forgotten: 0 }
      assert.deepEqual(await changesOf(store, { after: 1 }), { ids: ['c@2'], ...none })
      assert.deepEqual(await changesOf(store, { after: 2 }), { ids: [], ...none })
      assert.deepEqual(await changesOf(store, { instance: instance('9') }), {
        ids: [],
        position: 0,
        latest: 0,
        forgotten: 0,
      })
    },
  },
  {
    name: 'a change told again is the same one, for the tenant it was told for',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      committed(await store.recordChange(changed('a')))
      assert.deepEqual(
        committed(await store.recordChange(changed('a', { atMs: 1_050, files: [] }))),
        at(1),
      )
      assert.deepEqual(committed(await store.recordChange(changed('a', { tenant: 'bob' }))), at(2))
      assert.deepEqual((await changesOf(store)).ids, ['a@1', 'a@2'])
    },
  },
  {
    name: 'a change is found by its id, with what was put aside for it, by the tenant it was made for and while it is kept',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      const put = changed('a', { overwritten: 'kept-1', leftover: 'left-1' })
      committed(await store.recordChange(put))
      committed(await store.recordChange(changed('b')))
      const { workspace: _, ...kept } = put
      assert.deepEqual(read(await store.change('alice', 'a', 1_099)), { ...kept, position: 1 })
      const { overwritten, leftover } = read(await store.change('alice', 'b', 1_000))!
      assert.deepEqual([overwritten, leftover], [null, null])
      assert.equal(read(await store.change('alice', 'a', 1_100)), null)
      assert.equal(read(await store.change('bob', 'a', 1_000)), null)
      assert.equal(read(await store.change('alice', 'c', 1_000)), null)
    },
  },
  {
    name: 'a change is recorded only of an instance of the workspace, whoever still takes part in it',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      committed(await store.register(second()))
      const nowhere = { kind: 'no-instance' }
      for (const over of [{ instance: instance('9') }, { workspace: 'wsp_2' }])
        assert.deepEqual(committed(await store.recordChange(changed('a', over))), nowhere)
      committed(await store.destroy(destroy('x1')))
      assert.deepEqual(committed(await store.recordChange(changed('a'))), at(1))
    },
  },
  {
    name: 'a change whose time is over is not read, whether it is forgotten yet or not, and its position is not used again',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      committed(await store.recordChange(changed('a')))
      committed(await store.recordChange(changed('b', { expiresAtMs: 1_500 })))
      const past = { ids: ['b@2'], position: 2, latest: 2, forgotten: 1 }
      assert.deepEqual(await changesOf(store, { atMs: 1_099 }), {
        ids: ['a@1', 'b@2'],
        position: 2,
        latest: 2,
        forgotten: 0,
      })
      assert.deepEqual(await changesOf(store, { atMs: 1_100 }), past)
      const first = { ids: [], position: 1, latest: 2, forgotten: 1 }
      assert.deepEqual(await changesOf(store, { atMs: 1_100, limit: 1 }), first)
      const next = { ids: ['b@2'], position: 2, latest: 2, forgotten: 0 }
      assert.deepEqual(await changesOf(store, { atMs: 1_100, after: 1 }), next)
      const late = changed('c', { atMs: 1_100, expiresAtMs: 1_600 })
      assert.deepEqual(committed(await store.recordChange(late)), at(3))
      assert.deepEqual(await changesOf(store, { atMs: 1_000 }), {
        ids: ['b@2', 'c@3'],
        position: 3,
        latest: 3,
        forgotten: 1,
      })
      assert.deepEqual(
        committed(await store.recordChange(changed('d', { atMs: 9_000, expiresAtMs: 9_100 }))),
        at(4),
      )
      assert.deepEqual(await changesOf(store, { atMs: 9_100 }), {
        ids: [],
        position: 4,
        latest: 4,
        forgotten: 4,
      })
    },
  },
  {
    name: 'a change that could not be recorded takes a position nothing is read at, once for each time it is noted',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      const { tenant, workspace, instance: of } = changed('a')
      const missed = { tenant, workspace, instance: of }
      assert.deepEqual(committed(await store.noteUnrecorded(missed)), at(1))
      committed(await store.recordChange(changed('a')))
      assert.deepEqual(await changesOf(store), {
        ids: ['a@2'],
        position: 2,
        latest: 2,
        forgotten: 1,
      })
      assert.deepEqual(committed(await store.noteUnrecorded(missed)), at(3))
      const over = { ids: [], position: 3, latest: 3, forgotten: 3 }
      assert.deepEqual(await changesOf(store, { after: 2 }), over)
      const elsewhere = { ...missed, instance: instance('9') }
      assert.deepEqual(committed(await store.noteUnrecorded(elsewhere)), { kind: 'no-instance' })
    },
  },
  {
    name: 'what became of an instance no longer in use is missing in the one in use at the same place, once',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      const { tenant, workspace } = changed('a')
      const missed = { tenant, workspace, instance: instance('1') }
      const ending = { ...missed, operation: 'd1', digest: 'd-d1' }
      committed(await store.dissociate(ending))
      assert.deepEqual(committed(await store.recordChange(changed('a'))), at(1))
      const next = instance('3')
      const place = { occupancy: '/a', address: '/a', revision: 2 }
      assert.deepEqual(committed(await store.associate(associate({ instance: next, ...place }))), {
        kind: 'done',
        value: { instance: next },
        changed: true,
      })
      assert.deepEqual(committed(await store.recordChange(changed('a'))), at(1))
      assert.equal((await changesOf(store, { instance: next })).latest, 0)
      assert.deepEqual(committed(await store.recordChange(changed('b'))), at(2, next))
      assert.deepEqual((await changesOf(store)).ids, ['a@1', 'b@2'])
      const lacking = (position: number) => ({
        ids: [],
        position,
        latest: position,
        forgotten: position,
      })
      assert.deepEqual(await changesOf(store, { instance: next }), lacking(1))
      assert.deepEqual(committed(await store.noteUnrecorded(missed)), at(3, next))
      assert.deepEqual(await changesOf(store, { instance: next }), lacking(2))
    },
  },
  {
    name: 'a super-admin destroys; a participant does not',
    async run(make) {
      const store = await make()
      committed(await store.register(register()))
      committed(await store.govern(change('g1', 'grant-participation')))
      assert.deepEqual(committed(await store.destroy(destroy('x1', 'bob'))), DENIED)
      committed(await store.govern(change('a1', 'grant-admin')))
      assert.deepEqual(committed(await store.destroy(destroy('x2', 'bob'))), DONE)
      assert.equal(read(await store.state('alice', 'wsp_1')), null)
    },
  },
]
