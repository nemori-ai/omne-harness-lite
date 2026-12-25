// @module-tag slow
// C502 on the release tree: whether a login may act for a tenant and whether an agent's action is let through are
// two judgements, and neither gives the other. A login that is no member of the tenant gets no operation of drbs/v2
// however freely the agent's gates stand; what a person does directly still asks when an agent starts it.
import { afterEach, describe, expect, it } from 'vitest'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { mailInDrb, sending, setMailGate } from '../drb-resources/mail-tree.ts'
import { drbsAs } from '../drb-resources/person.ts'
import { stranger } from '../media-canvas/support.ts'
import { modernPeer, type ModernPeer } from '../mcp/peer.ts'
import { plannedModel } from '../../support/planned-model.ts'

type Name = keyof (typeof drbProtocol)['operations']
const peers: ModernPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})
async function mailPeer() {
  const peer = await modernPeer([], { mail: true })
  peers.push(peer)
  return peer
}

const ON_PLACE = {
  session: 'session-2',
  controlId: 'c1',
  seen: { kind: 'none', emptied: false },
  what: { kind: 'workspace', identity: 'wsp_1' },
}
/** A body of each operation that the contract takes, naming the DRB of the tenant asked for. */
const SAMPLES: Readonly<Record<Name, (drb: string) => object>> = {
  list: () => ({ state: 'open', text: '', limit: 10 }),
  show: drb => ({ drb }),
  history: drb => ({ drb, after: 0, limit: 10 }),
  create: () => ({ title: 't', purpose: '', scope: '', members: [], request: 'x' }),
  derive: drb => ({
    title: 't',
    purpose: '',
    scope: '',
    request: 'd',
    from: drb,
    keep: [],
    reference: false,
    add: [],
  }),
  adjust: drb => ({ drb, expected: 1, change: { title: 'Summer' } }),
  use: drb => ({ drb, session: 'session-2', controlId: 'c1' }),
  leave: () => ({ session: 'session-2', controlId: 'c1' }),
  subscribe: drb => ({ drb, consumer: 'session-2', filter: null }),
  unsubscribe: drb => ({ drb, consumer: 'session-2' }),
  follow: drb => ({ drb }),
  unfollow: drb => ({ drb }),
  handoff: drb => ({ drb, to: 'session-2', request: 'h1', words: 'go on' }),
  note: drb => ({ drb, member: null, words: 'the 12th', request: null }),
  do: drb => ({ drb, operation: 'thread.send_reply', input: { text: 'hi' }, request: 'o1' }),
  impact: drb => ({ drb, action: 'release' }),
  release: drb => ({ drb, basis: 'b' }),
  delete: drb => ({ drb, basis: 'b' }),
  attached: () => ({ session: 'session-2' }),
  attach: () => ({ ...ON_PLACE, readonly: false }),
  replace: () => ({ ...ON_PLACE, readonly: false }),
  'set-read-only': () => ({ ...ON_PLACE, readonly: true }),
  detach: () => ON_PLACE,
  'make-main': () => ON_PLACE,
  'for-new-session': () => ({
    createCallId: 'new-1',
    places: [{ what: ON_PLACE.what, readonly: false }],
  }),
  name: () => ({ session: 'session-2', controlId: 'c1', revision: 1, title: 'Site' }),
}
const NAMES = Object.keys(drbProtocol.operations) as Name[]

/** One operation of drbs/v2 asked by the login of `home` for the tenant of `of`. */
async function asked(tree: ReleaseTree, home: string, of: string, name: Name, drb: string) {
  const response = await fetch(`http://127.0.0.1:${String(tree.port)}/api/drbs/v2/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(home)}`,
      'omne-message-id': `m-independence-${name}-${String(Math.random())}`,
      'omne-contract-revision': '6',
    },
    body: JSON.stringify({ tenant: savedTenant(of), ...SAMPLES[name](drb) }),
  })
  return ((await response.json()) as { outcome: string }).outcome
}
const drbOf = async (tree: ReleaseTree) => {
  const listed = await drbsAs(tree)('list', { state: 'open', text: '', limit: 10 })
  return (listed.body['drbs'] as readonly Readonly<{ id: string }>[])[0]!.id
}

describe('who may act for a tenant and what an agent is let do are judged apart, on the release tree', () => {
  it(
    'with every gate of the agent open, a login that is no member of the tenant is denied each operation of drbs/v2, and in its own tenant the DRB is not there',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const peer = await mailPeer()
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        await mailInDrb(tree, peer)
        await setMailGate(tree, 'auto')
        const drb = await drbOf(tree)
        const gina = await stranger(tree)
        const denied = await Promise.all(
          NAMES.map(async name => [name, await asked(tree, gina, tree.home, name, drb)]),
        )
        expect(denied).toEqual(NAMES.map(name => [name, 'denied']))
        expect(await asked(tree, tree.home, tree.home, 'show', drb)).toBe('succeeded')
        const hers = await Promise.all(
          (['show', 'history', 'do', 'follow', 'release'] as const).map(name =>
            asked(tree, gina, gina, name, drb),
          ),
        )
        expect(hers).toEqual(['not-found', 'not-found', 'not-found', 'not-found', 'not-found'])
        expect(peer.mail.sent()).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'what the person does directly asks nobody; the same operation started by an agent waits for a card, and nothing more is sent meanwhile',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const peer = await mailPeer()
      const options = { script: plannedModel, permission: 'auto_permission' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { session, send, ended } = await mailInDrb(tree, peer)
        const drb = await drbOf(tree)
        const mine = await drbsAs(
          tree,
          tree.home,
          4,
        )('do', {
          drb,
          operation: 'thread.send_reply',
          input: { text: 'Is the size right?' },
          request: 'person-1',
        })
        expect([mine.outcome, peer.mail.sent().length]).toEqual(['succeeded', 1])
        expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
        await send([sending('agent-1')])
        const card = await pendingCard(tree, session, 'the send the agent started')
        expect(card.question).toMatchObject({
          kind: 'release',
          target: { tool: 'mcp__mail', command: 'send_reply' },
          gateTitle: '调用这个接入点的动作',
        })
        expect(peer.mail.sent().length).toBe(1)
        await answerCard(tree, card, ['--option', 'deny-once'], 'deny-agent')
        await ended()
        expect(peer.mail.sent().length).toBe(1)
      })
      expect(exitCode).toBe(0)
    },
  )
})
