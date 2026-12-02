// @module-tag slow
// C202 on the release tree: a session follows one member, another follows the whole DRB, a person follows it too; what stands in Notification is what the intents derive, awake, asleep and after release.
import { describe, expect, it } from 'vitest'
import type { DrbId, DrbServices, ResourceKind } from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantIdSchema, type RecipientRef } from '@omne-harness/notification-contract'
import {
  notificationSendingKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { sendAsSource } from '../../../src/rows/notification/source-send.ts'
import { onReleaseTree, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { askerOf, drbCall, heard, planned, sessionOf } from './tree.ts'

const READ_ONLY = 'test.read-only'
/** A kind whose members can only be read again. */
const readOnlyKind: ResourceKind = {
  title: 'Read-only thing',
  reference: 'a thing by its name',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a thing' }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'it is only read' }),
  changes: async () => ({ state: 'query-only', how: 'show reads it again' }),
  contributes: async () => ({ roots: [], layer: [] }),
  settle: async () => ({ state: 'done' }),
}
const PERSON = { kind: 'person' } as const
const agent = (session: string): RecipientRef => ({ kind: 'agent', ref: session })
const CODER = { kind: 'subject', equals: 'coding' } as const
const reports = ['delivered', 'failed'].map(type => ['dispatch.reports', type, CODER, 'weak'])
const itself = (id: DrbId) =>
  ['drb.operation', 'drb.member', 'drb.note', 'drb.woke'].map(type => [
    'drb.drbs',
    type,
    { kind: 'subject', equals: id },
    'weak',
  ])

/** The subscriptions of a recipient that stand in Notification on DRB's and the reports' sources: source, type, scope and level. */
async function standing(tree: ReleaseTree, recipient: RecipientRef) {
  const tenant = tenantIdSchema.parse(askerOf(tree).tenant)
  const actor =
    recipient.kind === 'person'
      ? ({ kind: 'owner' } as const)
      : ({ kind: 'agent', recipient } as const)
  const listed = await tree.scope
    .get(notificationSubscriptionsKey)
    ?.list({ tenant, subject: null, actor }, recipient)
  if (listed?.kind !== 'done') return listed?.kind ?? 'absent'
  return listed.value
    .filter(each => ['drb.drbs', 'dispatch.reports'].includes(each.source) && !each.expired)
    .map(each => [each.source, each.type, each.scope, each.level])
}

/** A report about the coder, handed to Notification as the source itself. */
const report = (tree: ReleaseTree, eventId: string) =>
  sendAsSource(tree.scope.get(notificationSendingKey), {
    tenant: askerOf(tree).tenant,
    source: 'dispatch.reports' as never,
    eventId,
    type: 'delivered',
    subject: 'coding',
    at: new Date().toISOString(),
    title: `报告 ${eventId}`,
    body: 'done',
    locator: null,
    named: [],
  })
const heardReports = async (tree: ReleaseTree, session: string) => {
  const all = await heard(tree, session, ['dispatch.reports'])
  return Array.isArray(all) ? all.map(each => each[0]) : all
}

describe('following a DRB and its members, on the release tree', () => {
  it(
    'writes one member for the session that names it and the whole for the others, keeps only the DRB itself asleep, and nothing of a member reaches anyone after release',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const options = { script: planned, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        putResourceKind(tree.scope, READ_ONLY, readOnlyKind)
        const services = tree.scope.get(drbKey) as DrbServices
        const asker = askerOf(tree)
        const by = { kind: 'person', principal: 'owner' } as const
        const a = await sessionOf(tree)
        const b = await sessionOf(tree)
        const made = await a.step(
          drbCall('create', {
            title: 'poster',
            purpose: 'the spring poster',
            scope: '',
            members: [
              {
                ref: { kind: 'dispatch.agent', identity: 'coding' },
                role: { name: 'coder', purpose: '' },
              },
              { ref: { kind: READ_ONLY, identity: 'brief' }, role: { name: 'brief', purpose: '' } },
            ],
            request: 'make-poster',
            use: true,
          }),
        )
        expect(made).toContain('done DRB create')
        const listed = await services.manage.list(asker, { state: 'open', text: '', limit: 10 })
        if (listed.kind !== 'done') throw new Error(JSON.stringify(listed))
        const id = listed.value[0]!.id

        const one = await a.step(drbCall('subscribe', { member: 'coder' }))
        expect(one).toContain('done DRB subscribe')
        expect(one).toContain('"following":2')
        const refused = await a.step(drbCall('subscribe', { member: 'brief' }))
        expect(refused).toContain(
          'refused query-only: its changes can only be read: show reads it again',
        )
        expect(await b.step(drbCall('use', { drb: id }))).toContain('done DRB use')
        expect(await b.step(drbCall('subscribe', {}))).toContain('"following":3')
        const mine = await services.use.subscribe(asker, {
          recipient: PERSON,
          drb: id,
          member: null,
        })
        expect(mine).toEqual({ kind: 'done', value: { following: 3, waiting: [] } })

        const all = async () => [
          await standing(tree, agent(a.session)),
          await standing(tree, agent(b.session)),
          await standing(tree, PERSON),
        ]
        const awake = [reports, [...itself(id), ...reports], [...itself(id), ...reports]]
        expect(await all()).toEqual(awake)
        expect((await report(tree, 'r1')).kind).toBe('taken')
        expect([await heardReports(tree, a.session), await heardReports(tree, b.session)]).toEqual([
          ['r1'],
          ['r1'],
        ])

        expect((await services.close.sleep(asker, by, id)).kind).toBe('done')
        const asleep = [[], itself(id), itself(id)]
        const same = (wanted: unknown) => (now: unknown) =>
          JSON.stringify(now) === JSON.stringify(wanted)
        expect(await pollUntil('only the DRB itself to stand', all, same(asleep))).toEqual(asleep)
        expect((await report(tree, 'r2')).kind).toBe('taken')
        expect((await services.close.wake(asker, by, id)).kind).toBe('done')
        expect(await pollUntil('the members to stand again', all, same(awake))).toEqual(awake)

        const impact = await services.close.impact(asker, id, 'release')
        if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
        expect((await services.close.release(asker, by, id, impact.value.basis)).kind).toBe('done')
        const record = await services.manage.history(asker, id, 0, 50)
        const checked =
          record.kind === 'done'
            ? record.value.findLast(entry => entry.what.kind === 'checked')
            : undefined
        expect(checked?.what).toEqual({
          kind: 'checked',
          members: [
            { member: 'm1', role: 'coder', verified: true },
            {
              member: 'm2',
              role: 'brief',
              verified: false,
              note: 'its kind does not say whether it checked',
            },
          ],
        })
        // B follows the whole DRB: it heard that it woke, with what could not be checked. A follows one member only.
        const woke = [
          `woke:${id}:${String(checked?.seq)}`,
          'drb.woke',
          'poster：醒了，有 1 样核不了',
        ]
        const closing = [`closed:${id}`, 'drb.released', 'DRB 已释放：poster']
        const told = await pollUntil(
          'the release reaches who followed the whole',
          async () => [await heard(tree, b.session), await all()],
          ([notices]) => Array.isArray(notices) && notices.some(each => each[1] === 'drb.released'),
        )
        expect(told).toEqual([
          [woke, closing],
          [[], [], []],
        ])
        expect((await report(tree, 'r3')).kind).toBe('taken')
        expect([
          await heardReports(tree, a.session),
          await heardReports(tree, b.session),
          await heard(tree, a.session),
        ]).toEqual([['r1'], ['r1'], []])
      })
      expect(exitCode).toBe(0)
    },
  )
})
