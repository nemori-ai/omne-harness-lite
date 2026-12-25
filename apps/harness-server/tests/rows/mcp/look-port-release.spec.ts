// @module-tag slow
// #2687: a protocol of a plugin asks the endpoint the same plugin brings, on the release tree: what the peer got is counted there.
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { command, plannedModel } from '../../support/planned-model.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { originOf, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { plannedSession, ran } from '../drb-resources/mail-tree.ts'
import { testPeer, type TestPeer } from './peer.ts'

const manifest = (target: string) => ({
  schema: 1,
  name: 'life',
  summary: 'A shop, and a card that follows an order there.',
  server: {
    needs: ['mcp'],
    members: [
      {
        point: 'mcp.endpoints',
        key: 'shop',
        title: '店',
        data: {
          name: 'shop',
          transport: 'streamable-http',
          auth: 'none',
          gates: [
            { id: 'look', title: '查订单', actions: ['order-state'] },
            { id: 'invoke', title: '下单', ceiling: 'ask' },
          ],
          defaults: { target },
        },
      },
      {
        point: 'access.protocols',
        key: 'life/v1',
        title: '查订单',
        module: 'protocol.js',
        export: 'make',
      },
    ],
  },
})
const PROTOCOL = `const text = { kind: 'text' }
export const make = () => ({
  contract: {
    name: 'life',
    major: 1,
    operations: {
      ask: { effect: 'read', limit: 'small', body: { kind: 'object', fields: { action: { rule: text }, text: { rule: text } } }, result: text },
    },
  },
  handlers: {
    async ask({ action, text }, { ports }) {
      return { outcome: 'succeeded', body: JSON.stringify(await ports.mcp.look({ endpoint: 'shop', action, arguments: { text } })) }
    },
  },
})
`

/** The peer as this machine reaches it: while it is away no session is known any more, and none can be opened. */
async function wayTo(target: string) {
  let away = false
  const server = createServer((from, to) => {
    if (away && from.headers['mcp-session-id'] !== undefined) return void to.writeHead(404).end()
    if (away) return void from.socket.destroy()
    const { method, headers } = from
    const onward = request(target, { method, headers }, back => {
      to.writeHead(back.statusCode ?? 502, back.headers)
      back.pipe(to)
    })
    onward.on('error', () => to.destroy())
    to.on('close', () => onward.destroy())
    from.pipe(onward)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  ways.push(server)
  return {
    target: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    lose() {
      away = true
      server.closeAllConnections()
    },
    restore() {
      away = false
    },
  }
}

const ways: ReturnType<typeof createServer>[] = []
const callsOf = (peer: TestPeer) => peer.calls.length
const peers: TestPeer[] = []
afterEach(async () => {
  for (const server of ways.splice(0)) {
    server.closeAllConnections()
    server.close()
  }
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

/** What the protocol of the plugin answers its person, or the status when it is not mounted. */
async function ask(tree: ReleaseTree, action: string, text: string): Promise<unknown> {
  const reply = await fetch(`${originOf(tree.port)}/api/life/v1/ask`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'omne-message-id': `m-${Math.random()}`,
      authorization: `Bearer ${savedLoginProof(tree.home)}`,
      'omne-acting-tenant': savedTenant(tree.home),
    },
    body: JSON.stringify({ action, text }),
  })
  return reply.status === 200
    ? JSON.parse(((await reply.json()) as { body: string }).body)
    : reply.status
}

async function setLook(tree: ReleaseTree, pick: 'auto' | 'ask') {
  const { principal, tenant } = await loginAccess(tree)
  const owner = { kind: 'asset', category: 'plugin', name: 'life' } as const
  const item = { principal, tenant, owner, item: 'mcp-shop-look' }
  const before = await faceOf(tree).describe(item)
  if (before.kind !== 'described') throw new Error(JSON.stringify(before))
  const written = await faceOf(tree).set({
    ...item,
    operation: `look-${pick}-${before.item.revision}`,
    expectedRevision: before.item.revision,
    value: { kind: 'permission', pick },
  })
  expect(written).toMatchObject({ kind: 'written' })
}

it(
  'answers what the peer says once the person set looking to automatic, and never sends what orders nor asks an endpoint of the tenant under that name',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const actions = ['order-state', 'order'].map(name => ({
      name,
      description: name,
      answer: 'echo' as const,
    }))
    const [mine, theirs] = [await testPeer(actions), await testPeer(actions)]
    peers.push(mine, theirs)
    const way = await wayTo(mine.target)
    const exit = await onReleaseTree({ script: plannedModel }, async tree => {
      const made = await uploadPlugin(
        tree.clients.assets,
        tenantOf(savedTenant(tree.home)),
        'life',
        { 'plugin.json': JSON.stringify(manifest(way.target)), 'protocol.js': PROTOCOL },
      )
      expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
      const first = await pollUntil(
        'the protocol of the plugin to be mounted',
        () => ask(tree, 'order-state', '1'),
        seen => typeof seen === 'object',
      )
      expect(first).toEqual({ outcome: 'refused', reason: 'asks-person' })

      await setLook(tree, 'auto')
      expect(await ask(tree, 'order-state', '1')).toEqual({
        outcome: 'done',
        value: { text: 'order-state answered 1', structured: null },
      })
      expect(await ask(tree, 'order-state', '1')).toMatchObject({
        reason: expect.stringMatching(/^too-soon: wait \d+ ms$/u),
      })
      for (const action of ['order', 'added-later'])
        expect(await ask(tree, action, '2')).toEqual({ outcome: 'refused', reason: 'not-a-look' })

      way.lose()
      const awayFor = [await ask(tree, 'order-state', '5'), await ask(tree, 'order-state', '6')]
      for (const answer of awayFor)
        expect((answer as { outcome: string }).outcome).toMatch(/^(?:unavailable|unknown)$/u)
      way.restore()
      expect(await ask(tree, 'order-state', '7')).toMatchObject({
        outcome: 'done',
        value: { text: 'order-state answered 7' },
      })

      await setLook(tree, 'ask')
      expect(await ask(tree, 'order-state', '3')).toEqual({
        outcome: 'refused',
        reason: 'asks-person',
      })
      expect([callsOf(mine), callsOf(theirs)]).toEqual([2, 0])

      const { step, settled } = await plannedSession(tree)
      const shown = await settled(
        step(command('OmneExtensionPoints', 'show', { name: 'plugin.ports/mcp' }, 'read the port')),
      )
      for (const told of ['endpoint', 'action', 'arguments', 'asks-person', 'not-a-look'])
        expect(shown).toContain(told)

      // Two endpoints under one name are a conflict on the point: neither is in effect, so neither is asked.
      await setLook(tree, 'auto')
      await ran(tree, [
        'asset',
        'create',
        'mcp:shop',
        '--data',
        '{"name":"shop","transport":"streamable-http","auth":"none"}',
      ])
      await ran(tree, [
        'setting',
        'set',
        'mcp:shop',
        'target',
        '--value',
        JSON.stringify(theirs.target),
      ])
      expect(await ask(tree, 'order-state', '4')).toEqual({
        outcome: 'refused',
        reason: 'not-yours',
      })
      expect([callsOf(mine), callsOf(theirs)]).toEqual([2, 0])
    })
    expect(exit).toBe(0)
  },
)
