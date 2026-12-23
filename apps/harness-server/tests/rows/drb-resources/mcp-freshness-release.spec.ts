// @module-tag slow
// C203 on the release tree: an MCP endpoint in a DRB answers by who asks, says what it last was while it cannot be reached, and whether its events arrive.
import { afterEach, describe, expect, it } from 'vitest'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { onReleaseTreeRuns, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { sessionOf } from '../drb-notification/tree.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { modernPeer, type ModernPeer } from '../mcp/peer.ts'
import { drbsAs } from './person.ts'
import { drbCall, plannedModel } from '../../support/planned-model.ts'

const peers: ModernPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

async function ran(tree: ReleaseTree, args: readonly string[]): Promise<string> {
  const done = await tree.cli(args)
  expect(done.status, `${args.join(' ')}: ${done.stdout}${done.stderr}`).toBe(0)
  return done.stdout
}
type Member = Readonly<{ availability: any; changes: any }>
/** The one member of the DRB as the person reads it over drbs/v2 at revision 3. */
async function memberOf(tree: ReleaseTree, drb: string): Promise<Member> {
  const shown = await drbsAs(tree, tree.home, 3)('show', { drb })
  expect(shown.outcome, JSON.stringify(shown.body)).toBe('succeeded')
  const { availability, changes } = (shown.body['members'] as Member[])[0]!
  return { availability, changes }
}
const REPLIES = [
  { type: 'reply.received', scope: { kind: 'all' }, filter: { thread: { equals: 't-42' } } },
]
const GONE = 'the endpoint cannot be reached now: it did not answer the last time it was asked'
const NO_PROGRAMS = {
  state: 'missing',
  condition:
    'program calls of this endpoint are not allowed, and a DRB does its actions as program calls',
  next: 'allow program calls of this endpoint in the MCP settings',
}

describe('an MCP endpoint in a DRB says how fresh its answer is, on the release tree', () => {
  it(
    'is ready for the person and lacks program calls for an agent; after a restart it says what it last was and when; listed again it is ready; with the peer gone its events are interrupted and a waking cannot check it',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const peer = await modernPeer([], {
        mail: true,
        events: [
          {
            name: 'reply.received',
            description: 'a reply came in a thread',
            delivery: ['poll', 'push'],
            inputSchema: { type: 'object', properties: { thread: { type: 'string' } } },
            payloadSchema: { type: 'object' },
          },
        ],
      })
      peers.push(peer)
      const facts = { drb: '', listedAfter: '', listedBefore: '' }
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          const data = '{"name":"mail","transport":"streamable-http","auth":"none"}'
          await ran(tree, ['asset', 'create', 'mcp:mail', '--data', data])
          const target = JSON.stringify(peer.target)
          await ran(tree, ['setting', 'set', 'mcp:mail', 'target', '--value', target])
          facts.listedAfter = new Date().toISOString()
          await ran(tree, ['mcp', 'refresh', 'mail'])
          facts.listedBefore = new Date().toISOString()
          const made = await drbsAs(tree)('create', {
            title: 'poster',
            purpose: 'ask Zhang San about the size',
            scope: '',
            members: [
              {
                ref: { kind: 'mcp.endpoint', identity: 'mail', scope: { thread: 't-42' } },
                role: { name: 'thread', purpose: 'the mail thread with Zhang San' },
              },
            ],
            request: 'make-poster',
          })
          expect(made.outcome, JSON.stringify(made.body)).toBe('succeeded')
          facts.drb = made.body['drb'].id
          const mine = await memberOf(tree, facts.drb)
          expect([mine.availability, mine.changes.subscriptions, mine.changes.standing]).toEqual([
            { state: 'ready' },
            REPLIES,
            { state: 'watching' },
          ])
          // The person is not held to the setting in the act either: the mail goes out though program calls are not allowed.
          const sent = await drbsAs(
            tree,
            tree.home,
            3,
          )('do', {
            drb: facts.drb,
            operation: 'thread.send_reply',
            input: { text: 'Is the size right?' },
            request: 'person-1',
          })
          expect([sent.outcome, peer.mail.sent()], JSON.stringify(sent.body)).toEqual([
            'succeeded',
            [{ thread: 't-42', text: 'Is the size right?' }],
          ])
          const agent = await sessionOf(tree)
          const text = await agent.step(drbCall('show', { drb: facts.drb }))
          const shown = JSON.parse(text.slice(text.indexOf('{'))) as { members: Member[] }
          expect(shown.members[0]?.availability).toEqual(NO_PROGRAMS)
        },
        async tree => {
          const stale = await memberOf(tree, facts.drb)
          const { at } = stale.availability.lastKnown as { at: string }
          expect(stale.availability).toEqual({
            state: 'basis-unavailable',
            reason:
              'the endpoint cannot be reached now: no connection to it stands now; it connects when it is next used or refreshed',
            lastKnown: { state: 'ready', at },
          })
          expect([facts.listedAfter <= at, at <= facts.listedBefore]).toEqual([true, true])
          await ran(tree, ['mcp', 'refresh', 'mail'])
          expect((await memberOf(tree, facts.drb)).availability).toEqual({ state: 'ready' })

          const services = tree.scope.get(drbKey) as DrbServices
          // The person as the access plugin names them: MCP lists an endpoint again only for one who may use it.
          const { tenant, principal } = await loginAccess(tree)
          const asker = { tenant: drbTenantOf(tenant)!, principal }
          const by = { kind: 'person', principal: 'owner' } as const
          const id = facts.drb as never
          const wakes = async () => {
            const read = await drbsAs(
              tree,
              tree.home,
              3,
            )('history', {
              drb: facts.drb,
              after: 0,
              limit: 50,
            })
            return (read.body['wakes'] as { members: unknown }[]).map(each => each.members)
          }
          expect((await services.close.sleep(asker, by, id)).kind).toBe('done')
          expect((await services.close.wake(asker, by, id)).kind).toBe('done')
          expect(await wakes()).toEqual([[{ member: 'm1', role: 'thread', verified: true }]])
          // An agent that names the sleeping DRB wakes it in its own name.
          expect((await services.close.sleep(asker, by, id)).kind).toBe('done')
          const agent = await sessionOf(tree)
          expect(await agent.step(drbCall('show', { drb: facts.drb }))).toContain('"state":"awake"')
          expect((await wakes()).at(-1)).toEqual([{ member: 'm1', role: 'thread', verified: true }])

          const followed = await services.use.subscribe(asker, {
            recipient: { kind: 'person' },
            drb: id,
            member: 'thread',
          })
          expect(followed).toEqual({ kind: 'done', value: { following: 1, waiting: [] } })
          await pollUntil(
            'the stream of replies to be open',
            async () => peer.log.open(),
            open => open === 1,
          )
          // The peer ends the subscription: the events of the thread do not arrive any more.
          peer.log.terminate(-32024)
          const cut = await pollUntil(
            'the events of the endpoint to be seen as interrupted',
            () => memberOf(tree, facts.drb),
            now => now.changes.standing?.state === 'interrupted',
          )
          const { since, reason } = cut.changes.standing as { since: string; reason: string }
          expect(cut.changes.standing).toEqual({ state: 'interrupted', since, reason })
          expect([facts.listedBefore <= since, reason]).toEqual([
            true,
            'mail 的「reply.received」断了：对端拒绝了这条订阅',
          ])
          await peer.close()
          expect((await services.close.sleep(asker, by, id)).kind).toBe('done')
          expect((await services.close.wake(asker, by, id)).kind).toBe('done')
          const second = (await wakes()).at(-1)
          expect(second).toEqual([
            {
              member: 'm1',
              role: 'thread',
              verified: false,
              note: `${GONE} (list-failed)`,
            },
          ])
          const gone = (await memberOf(tree, facts.drb)).availability
          const last = gone.lastKnown as { at: string }
          expect(gone).toEqual({
            state: 'basis-unavailable',
            reason: `${GONE} (list-failed)`,
            lastKnown: { state: 'ready', at: last.at },
          })
          expect(facts.listedBefore <= last.at).toBe(true)
        },
      ])
      expect(exitCodes).toEqual([0, 0])
    },
  )
})
