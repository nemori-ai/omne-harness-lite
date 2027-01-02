import assert from 'node:assert/strict'
import {
  lastKnownOf,
  markReadonly,
  subscriptionsOf,
  watchingOf,
  type Asker,
  type ResourceKind,
  type ResourceRef,
  type Role,
} from '../index.ts'

/** A kind with members to ask after: one the asker sees and one that is not there; the same kind over a domain that cannot be read now; and, where the kind has them, who sees nothing, a member whose changes can be subscribed to and one that only can be read again. `partial` names each operation whose result may be a part of what was asked for, with the fields of the result that say so; empty when every result is whole. */
export type KindSubject = Readonly<{
  kind: ResourceKind
  blind: ResourceKind
  asker: Asker
  role: Role
  found: ResourceRef
  absent: ResourceRef
  stranger?: Asker
  /** Another way to write `found`, for a kind that has `named`. */
  written?: ResourceRef
  observable?: ResourceRef
  queryOnly?: ResourceRef
  partial: Readonly<Record<string, readonly string[]>>
}>
export type KindCase = Readonly<{
  name: string
  run(make: () => Promise<KindSubject>): Promise<void>
}>

const STATES = ['ready', 'missing', 'unavailable', 'basis-unavailable']

/** What every kind on `drb.resources` answers at revision 6, whatever it is a kind of. */
export const resourceKindCases: readonly KindCase[] = [
  {
    name: 'says what a member is, and gives one answer for a member that is not there and one the asker does not see',
    async run(make) {
      const { kind, asker, found, absent, stranger } = await make()
      const seen = await kind.resolve(found, asker)
      assert.equal(seen.state, 'found')
      if (seen.state === 'found') assert.ok(seen.title !== '' && typeof seen.describe === 'string')
      if (seen.state === 'found' && seen.bars === true) assert.equal(kind.directory, true)
      const none = await kind.resolve(absent, asker)
      assert.deepEqual(none, { state: 'not-found' })
      if (stranger !== undefined) assert.deepEqual(await kind.resolve(found, stranger), none)
    },
  },
  {
    name: 'keeps one reference for a member however it is written, and that one as it is; one the asker does not see is told as one that is not there',
    async run(make) {
      const { kind, asker, found, absent, stranger, written } = await make()
      assert.equal(kind.named === undefined, written === undefined)
      if (kind.named === undefined || written === undefined) return
      const kept = { state: 'named', ref: found }
      assert.deepEqual(await kind.named(written, asker), kept)
      assert.deepEqual(await kind.named(found, asker), kept)
      assert.deepEqual(await kind.named(absent, asker), { state: 'named', ref: absent })
      if (stranger === undefined) return
      assert.equal((await kind.named(written, stranger)).state, 'not-found')
    },
  },
  {
    name: 'says whether a member can be used now; when it cannot tell, what it last knew and when, or nothing',
    async run(make) {
      const { kind, blind, asker, found } = await make()
      const now = await kind.availability(found, asker)
      assert.ok(STATES.includes(now.state), now.state)
      const unread = await blind.availability(found, asker)
      assert.equal(unread.state, 'basis-unavailable')
      if (unread.state !== 'basis-unavailable') return
      assert.ok(unread.reason !== '')
      if (unread.lastKnown !== undefined) assert.deepEqual(lastKnownOf(unread), unread.lastKnown)
      assert.equal((await blind.resolve(found, asker)).state, 'basis-unavailable')
    },
  },
  {
    name: 'writes the subscriptions of an observable member the way every kind does, with whether it is watched now; says how to read again when it only can be read',
    async run(make) {
      const { kind, asker, found, observable, queryOnly } = await make()
      const any = await kind.changes(found, asker)
      assert.ok(['observable', 'query-only', 'unsupported'].includes(any.state), any.state)
      if (queryOnly !== undefined) {
        const read = await kind.changes(queryOnly, asker)
        assert.equal(read.state, 'query-only')
        if (read.state === 'query-only') assert.ok(read.how !== '')
      }
      if (observable === undefined) return
      const told = await kind.changes(observable, asker)
      assert.equal(told.state, 'observable')
      const entries = subscriptionsOf(told)
      assert.ok(entries !== null, `no subscriptions written right: ${JSON.stringify(told)}`)
      assert.ok(watchingOf(told) !== null, `no standing written right: ${JSON.stringify(told)}`)
      const keys = entries.map(each => JSON.stringify([each.type, each.scope, each.filter]))
      assert.equal(new Set(keys).size, keys.length)
    },
  },
  {
    name: 'offers operations by distinct names, each bound within the scope of its member',
    async run(make) {
      const { kind, asker, found, role } = await make()
      const offered = await kind.operations(found, role, asker)
      if (offered.state === 'unsupported') return assert.ok(offered.reason !== '')
      const names = offered.value.map(each => each.name)
      assert.equal(new Set(names).size, names.length)
      for (const each of offered.value) {
        assert.ok(each.target.tool !== '' && each.target.command !== '')
        assert.ok(['internal', 'external'].includes(each.effect))
      }
    },
  },
  {
    name: 'an operation whose result may be a part of what was asked for says in its summary which fields of the result tell',
    async run(make) {
      const { kind, asker, found, role, partial } = await make()
      const offered = await kind.operations(found, role, asker)
      const specs = offered.state === 'supported' ? offered.value : []
      for (const [name, marks] of Object.entries(partial)) {
        const spec = specs.find(each => each.name === name)
        assert.ok(spec !== undefined, `no operation ${name}`)
        assert.ok(marks.length > 0, `${name} names no field`)
        for (const mark of marks)
          assert.ok(spec.summary.includes(mark), `${name} does not name ${mark}: ${spec.summary}`)
      }
    },
  },
  {
    name: 'gives a session layer sources, and directories only when its kind says so, each with a name and whether it can be written',
    async run(make) {
      const { kind, asker, found } = await make()
      const given = await kind.contributes(found, asker)
      assert.ok(Array.isArray(given.roots) && Array.isArray(given.layer))
      assert.equal(given.roots.length > 0, kind.directory === true)
      for (const root of given.roots) {
        assert.ok(root.directory !== '' && root.name !== '')
        assert.equal(typeof root.writable, 'boolean')
      }
    },
  },
  {
    name: 'lets nothing be written in a directory member marked for reading only, and gives the rest as before',
    async run(make) {
      const { kind, asker, found } = await make()
      if (kind.directory !== true) return
      const plain = await kind.contributes(markReadonly(found, false), asker)
      const marked = await kind.contributes(markReadonly(found, true), asker)
      const placed = (each: typeof plain) => each.roots.map(root => [root.directory, root.name])
      assert.deepEqual(placed(marked), placed(plain))
      assert.deepEqual(marked.layer, plain.layer)
      assert.ok(marked.roots.every(root => !root.writable))
    },
  },
  {
    name: 'settles each event; on waking it says whether the member was checked again, and why not when it was not',
    async run(make) {
      const { kind, blind, asker, found } = await make()
      const drb = 'drb_conformance' as never
      for (const event of ['sleep', 'release', 'delete'] as const) {
        const settled = await kind.settle(found, event, drb, asker)
        assert.ok(['done', 'basis-unavailable'].includes(settled.state), settled.state)
      }
      assert.deepEqual(await kind.settle(found, 'wake', drb, asker), {
        state: 'done',
        verified: true,
      })
      const unread = await blind.settle(found, 'wake', drb, asker)
      assert.equal(unread.state, 'done')
      if (unread.state !== 'done') return
      assert.equal(unread.verified, false)
      assert.ok(typeof unread.note === 'string' && unread.note !== '')
    },
  },
]
