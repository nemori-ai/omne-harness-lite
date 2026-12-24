// @module-tag slow
// C203 on the release tree: a sleeping DRB an agent uses again wakes, records what each member answered, and tells who follows it.
import { describe, expect, it } from 'vitest'
import {
  settledOnWake,
  NO_CONTRIBUTION,
  type DrbServices,
  type ResourceKind,
} from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { drbsAs } from '../drb-resources/person.ts'
import { askerOf, heard, sessionOf } from './tree.ts'
import { drbCall, plannedModel } from '../../support/planned-model.ts'

const base = {
  reference: 'a thing by its name',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a thing' }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'it is only read' }),
  changes: async () => ({ state: 'query-only', how: 'show reads it again' }),
  contributes: async () => NO_CONTRIBUTION,
} satisfies Partial<ResourceKind>
/** A kind that checks its member again on waking, and one that answers as revision 2 did. */
const checkedKind: ResourceKind = {
  ...base,
  title: 'Checked thing',
  settle: async (_ref, event) =>
    event === 'wake' ? settledOnWake({ state: 'ready' }) : { state: 'done' },
}
const plainKind: ResourceKind = {
  ...base,
  title: 'Plain thing',
  settle: async () => ({ state: 'done' }),
}
const CHECKS = [
  { member: 'm1', role: 'drafts', verified: true },
  {
    member: 'm2',
    role: 'brief',
    verified: false,
    note: 'its kind does not say whether it checked',
  },
]

describe('waking a DRB, on the release tree', () => {
  it(
    'tells nothing while it sleeps; the agent that names it wakes it, the record says what each member answered, and the session that follows it holds one «醒了»',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        putResourceKind(tree.scope, 'test.checked', checkedKind)
        putResourceKind(tree.scope, 'test.plain', plainKind)
        const services = tree.scope.get(drbKey) as DrbServices
        const asker = askerOf(tree)
        const a = await sessionOf(tree)
        const member = (kind: string, name: string) => ({
          ref: { kind, identity: name },
          role: { name, purpose: '' },
        })
        const made = await a.step(
          drbCall('create', {
            title: 'poster',
            purpose: 'the spring poster',
            scope: '',
            members: [member('test.checked', 'drafts'), member('test.plain', 'brief')],
            request: 'make-poster',
            use: true,
          }),
        )
        expect(made).toContain('done DRB create')
        const listed = await services.manage.list(asker, { state: 'open', text: '', limit: 10 })
        if (listed.kind !== 'done') throw new Error(JSON.stringify(listed))
        const id = listed.value.drbs[0]!.id
        expect(await a.step(drbCall('subscribe', {}))).toContain('"following":1')

        const person = { kind: 'person', principal: 'owner' } as const
        expect((await services.close.sleep(asker, person, id)).kind).toBe('done')
        expect(await heard(tree, a.session)).toEqual([])
        expect(await a.step(drbCall('show', {}))).toContain('"state":"awake"')

        const record = await services.manage.history(asker, id, 0, 50)
        if (record.kind !== 'done') throw new Error(JSON.stringify(record))
        const [woke, checked] = record.value.slice(-2)
        expect([woke?.what, woke?.by.kind, checked?.what, checked?.by.kind]).toEqual([
          { kind: 'woke', revision: 1 },
          'agent',
          { kind: 'checked', members: CHECKS },
          'agent',
        ])
        const told = await pollUntil(
          'the session that follows it to hear that it woke',
          () => heard(tree, a.session),
          all => Array.isArray(all) && all.length >= 1,
        )
        expect(told).toEqual([
          [`woke:${id}:${String(checked!.seq)}`, 'drb.woke', 'poster：醒了，有 1 样核不了'],
        ])
        const shown = await drbsAs(tree, tree.home, 3)('show', { drb: id })
        const wakes = shown.body['wakes'] as { seq: number; members: unknown }[]
        expect(wakes.map(each => [each.seq, each.members])).toEqual([[checked!.seq, CHECKS]])
        const old = await drbsAs(tree)('show', { drb: id })
        expect([old.outcome, old.body['wakes']]).toEqual(['succeeded', undefined])
      })
      expect(exitCode).toBe(0)
    },
  )
})
