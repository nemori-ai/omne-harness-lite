// @module-tag slow
// An endpoint whose body divides its actions into permissions, on the release tree (MC-21): what a person sets on one
// gate says nothing of another, and a gate under a ceiling asks in a session that skips asking.
import { afterEach, describe, expect, it } from 'vitest'
import { command, plannedModel, type PlannedCall } from '../../support/planned-model.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { plannedSession, ran, setEndpointGate } from '../drb-resources/mail-tree.ts'
import { modernPeer, type ModernPeer } from './peer.ts'

const BODY = {
  name: 'shop',
  transport: 'streamable-http',
  auth: 'none',
  gates: [
    { id: 'look', title: '查看菜单', actions: ['menu'] },
    { id: 'invoke', title: '下单与其余动作', ceiling: 'ask' },
  ],
}

const peers: ModernPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

const run = (action: string, input: object): PlannedCall =>
  command('Tools', 'execute', { name: 'mcp__shop', command: action, arguments: input }, 'test call')

describe('an endpoint that divides its actions into permissions', () => {
  it(
    'runs what is only looked at without a card, asks for every other action even in a session that skips asking, and a denied gate leaves the other as it was',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const peer = await modernPeer([
        { name: 'menu', description: 'Reads the menu.', answer: 'echo' },
        { name: 'order', description: 'Places an order.', answer: 'echo' },
        { name: 'refund', description: 'Asks for the money back.', answer: 'echo' },
      ])
      peers.push(peer)
      const options = { script: plannedModel, permission: 'bypass-permissions' }
      const exit = await onReleaseTree(options, async tree => {
        await ran(tree, ['asset', 'create', 'mcp:shop', '--data', JSON.stringify(BODY)])
        const target = JSON.stringify(peer.target)
        await ran(tree, ['setting', 'set', 'mcp:shop', 'target', '--value', target])
        await ran(tree, ['mcp', 'refresh', 'shop'])
        const { session, send, ended, step, settled } = await plannedSession(tree)

        expect(await settled(step(run('menu', { text: 'today' })))).toContain('menu answered today')

        for (const action of ['order', 'refund']) {
          await send([run(action, { text: 'two burgers' })])
          const card = await pendingCard(tree, session, `the call of ${action}`)
          expect(card.question).toMatchObject({
            kind: 'release',
            target: { tool: 'mcp__shop', command: action },
            gateTitle: '下单与其余动作',
          })
          expect(JSON.stringify(card.question)).toContain('two burgers')
          await answerCard(tree, card, ['--option', 'allow-once'], `allow-${action}`)
          expect(await settled(ended())).toContain(`${action} answered two burgers`)
        }

        await setEndpointGate(tree, 'shop', 'deny')
        expect(await settled(step(run('order', { text: 'one more' })))).toContain(
          'a rule or a prohibition does not allow it',
        )
        expect(await settled(step(run('menu', { text: 'again' })))).toContain('menu answered again')
        expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
      })
      expect(exit).toBe(0)
    },
  )
})
