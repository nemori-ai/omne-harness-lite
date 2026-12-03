// @module-tag slow
// C503 (X01, X02) on the release tree: a platform with several products, each an MCP endpoint at its own service.
// Held by the tenant, each product has its own credential and its own permission, one denied leaves the other, a
// third is one more endpoint, and a DRB holds two of them. Put by one plugin, each product has its own address and
// the person works through it in a DRB, but it has no credential and no permission of its own, so an agent's call
// of it is not let through (it waits for a permission that is never declared): the second case writes down what holds.
import { afterEach, describe, expect, it } from 'vitest'
import type { ActionDiscovery, EndpointRef, Millis } from '@omne-harness/mcp-contract'
import { mcpActionDiscoveryKey } from '@omne-harness/mcp-cordis-contract/cordis'
import { loginAccess } from '../../model/public-stream-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'
import {
  planned,
  plannedSession,
  ran,
  setEndpointGate,
  type Call,
} from '../drb-resources/mail-tree.ts'
import { drbsAs } from '../drb-resources/person.ts'
import { testPeer, type TestPeer } from '../mcp/peer.ts'

const peers: TestPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

const calling = (name: string, text: string): Call => ({
  tool: 'Tools',
  command: 'execute',
  params: { name: `mcp__${name}`, command: 'echo', arguments: { text } },
})
const texts = (peer: TestPeer) => peer.calls.map(call => call.text)

/** A product's own service; with a key it answers only requests that carry that key. */
async function product(name: string, key?: string) {
  const actions = [{ name: 'echo', description: `Echoes in ${name}.`, answer: 'echo' } as const]
  const peer = await testPeer(actions, key === undefined ? {} : { bearer: key })
  peers.push(peer)
  return peer
}

type Owner =
  | Readonly<{ kind: 'asset'; category: 'mcp'; name: string }>
  | Readonly<{ kind: 'independent'; providerId: string; definitionId: string }>

function settingsOf(tree: ReleaseTree) {
  const tenant = tenantOf(savedTenant(tree.home))
  const { assets } = tree.clients
  type Value = Parameters<(typeof assets)['set-setting']>[0]['value']
  const read = (owner: Owner, item: string) => assets['describe-setting']({ tenant, owner, item })
  return {
    tenant,
    assets,
    /** The kind of an item as the person reads it, or the outcome when it is not read. */
    kindOf: async (owner: Owner, item: string) => {
      const answer = await read(owner, item)
      return answer.outcome === 'succeeded' ? answer.body.item.kind : answer.outcome
    },
    set: async (owner: Owner, item: string, value: Value, operation: string) => {
      const current = await settled(
        tree,
        `the setting ${item} to be read`,
        () => read(owner, item),
        answer => answer.outcome === 'succeeded',
      )
      if (current.outcome !== 'succeeded') throw new Error(JSON.stringify(current))
      const expectedRevision = current.body.item.revision
      return assets['set-setting']({ tenant, owner, item, operation, expectedRevision, value })
    },
  }
}
const text = (value: string) => ({ kind: 'ordinary', value: { kind: 'string', value } }) as never

/** Two members of a DRB the person makes, and one operation done through the second. */
async function heldInDrb(tree: ReleaseTree, first: string, second: string, words: string) {
  const person = drbsAs(tree, tree.home, 4)
  const member = (name: string) => ({
    ref: { kind: 'mcp.endpoint', identity: name },
    role: { name, purpose: '' },
  })
  const made = await person('create', {
    title: 'launch',
    purpose: 'the launch on the platform',
    scope: '',
    members: [member(first), member(second)],
    request: 'make-launch',
  })
  expect(made.outcome, JSON.stringify(made.body)).toBe('succeeded')
  const drb = made.body['drb'].id as string
  const shown = await person('show', { drb })
  const members = (shown.body['members'] as readonly Record<string, any>[]).map(each => [
    each['member'].role.name,
    each['availability'].state,
    each['operations'].list?.map((operation: { name: string }) => operation.name),
  ])
  const done = await person('do', {
    drb,
    operation: `${second}.echo`,
    input: { text: words },
    request: `${second}-1`,
  })
  return { members, done: done.outcome }
}

describe('a platform with several products, each an MCP endpoint, on the release tree', () => {
  it(
    'held by the tenant: each product has its own credential and permission; one denied leaves the other; a third is one more endpoint; a DRB holds two of them',
    { tags: ['slow'], timeout: 200_000 },
    async () => {
      const [mail, docs, sheets] = [
        await product('mail', 'mail-key'),
        await product('docs', 'docs-key'),
        await product('sheets', 'sheets-key'),
      ]
      const options = { script: planned, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const s = settingsOf(tree)
        const owner = (name: string) => ({ kind: 'asset', category: 'mcp', name }) as const
        /** The person adds one product: an endpoint, its address and its credential. */
        const add = async (name: string, peer: TestPeer, key = `${name}-key`) => {
          const data = JSON.stringify({ name, transport: 'streamable-http', auth: 'static' })
          await ran(tree, ['asset', 'create', `mcp:${name}`, '--data', data])
          await s.set(owner(name), 'target', text(peer.target), `${name}-target`)
          const secret = { kind: 'secret', secret: key } as const
          const kept = await s.set(owner(name), 'credential', secret, `${name}-credential`)
          expect(kept, `the credential of ${name}`).toMatchObject({ outcome: 'succeeded' })
          return (await tree.cli(['mcp', 'refresh', name])).status
        }
        expect([await add('mail', mail), await add('docs', docs)]).toEqual([0, 0])
        expect([
          await s.kindOf(owner('mail'), 'credential'),
          await s.kindOf(owner('docs'), 'credential'),
          await s.kindOf(owner('mail'), 'invoke'),
          await s.kindOf(owner('docs'), 'invoke'),
        ]).toEqual(['secret', 'secret', 'permission', 'permission'])

        const { step } = await plannedSession(tree)
        expect(await step(calling('mail', 'one'))).toContain('echo answered one')
        expect(await step(calling('docs', 'two'))).toContain('echo answered two')
        expect([texts(mail), texts(docs)]).toEqual([['one'], ['two']])

        // One product is denied: it is not called, and the other is as it was.
        await setEndpointGate(tree, 'mail', 'deny')
        expect(await step(calling('mail', 'three'))).not.toContain('echo answered')
        expect(await step(calling('docs', 'four'))).toContain('echo answered four')
        expect([texts(mail), texts(docs)]).toEqual([['one'], ['two', 'four']])

        // A third product is one more endpoint: nothing of the first two is touched.
        expect(await add('sheets', sheets)).toBe(0)
        expect(await step(calling('sheets', 'five'))).toContain('echo answered five')
        expect(await step(calling('docs', 'six'))).toContain('echo answered six')

        const held = await heldInDrb(tree, 'docs', 'sheets', 'seven')
        expect(held).toEqual({
          members: [
            ['docs', 'ready', ['echo']],
            ['sheets', 'ready', ['echo']],
          ],
          done: 'succeeded',
        })
        expect(texts(sheets)).toEqual(['five', 'seven'])

        // The credential of one product does not open another: each service takes only its own.
        const swapped = { kind: 'secret', secret: 'docs-key' } as const
        await s.set(owner('sheets'), 'credential', swapped, 'sheets-credential-wrong')
        expect(await step(calling('sheets', 'eight'))).not.toContain('echo answered')
        expect(await step(calling('docs', 'nine'))).toContain('echo answered nine')
        expect([texts(sheets), texts(mail)]).toEqual([['five', 'seven'], ['one']])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'put by one plugin: each product has its own address and connects, a third is added by the plugin alone, the person works through a DRB that holds two; none has a credential or a permission of its own, and one that needs a credential does not connect',
    { tags: ['slow'], timeout: 200_000 },
    async () => {
      const [mail, docs, sheets] = [
        await product('mail'),
        await product('docs'),
        await product('sheets'),
      ]
      const options = { script: planned, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const s = settingsOf(tree)
        const manifest = (products: readonly string[]) =>
          JSON.stringify({
            schema: 1,
            name: 'platform',
            summary: 'A platform with several products, each an endpoint.',
            server: {
              members: products.map(name => ({
                point: 'mcp.endpoints',
                key: name,
                data: {
                  name,
                  transport: 'streamable-http',
                  auth: name === 'vault' ? 'static' : 'none',
                },
              })),
            },
          })
        const publish = async (products: readonly string[], operation: string) => {
          const files = { 'plugin.json': manifest(products) }
          const made = await uploadPlugin(s.assets, s.tenant, 'platform', files, operation)
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        }
        const owner = (name: string) =>
          ({
            kind: 'independent',
            providerId: 'plugin:platform',
            definitionId: `mcp:${name}`,
          }) as const
        /** Asks the product for its actions again, with the address the person gave it. */
        const refreshed = (name: string) => {
          const discovery = tree.scope.get(mcpActionDiscoveryKey) as ActionDiscovery<unknown>
          const ref = { name, holding: `plugin:platform/${name}` } as unknown as EndpointRef
          return settled(
            tree,
            `the product ${name} to connect`,
            async () =>
              discovery.refresh(await loginAccess(tree), { ref, connectBound: 10_000 as Millis }),
            answer => 'ok' in answer && answer.ok.kind === 'published',
          )
        }
        const connect = async (name: string, peer: TestPeer) => {
          const written = await s.set(owner(name), 'target', text(peer.target), `${name}-target`)
          expect(written, `the address of ${name}`).toMatchObject({ outcome: 'succeeded' })
          return refreshed(name)
        }
        await publish(['mail', 'docs'], 'up-platform-1')
        await connect('mail', mail)
        await connect('docs', docs)

        // What a product of a plugin has, and what it has not: read as the person reads it, under either owner.
        const asAsset = { kind: 'asset', category: 'mcp', name: 'mail' } as const
        expect([
          await s.kindOf(owner('mail'), 'target'),
          await s.kindOf(owner('mail'), 'credential'),
          await s.kindOf(owner('mail'), 'invoke'),
          await s.kindOf(asAsset, 'credential'),
          await s.kindOf(asAsset, 'invoke'),
        ]).toEqual(['ordinary', 'not-visible', 'not-visible', 'not-visible', 'not-visible'])

        // A third product: the plugin names it and the person gives it its address; the first two stay connected.
        await publish(['mail', 'docs', 'sheets'], 'up-platform-2')
        await connect('sheets', sheets)
        // The plugin was published again: the first two keep the address the person gave them.
        await refreshed('docs')
        await refreshed('mail')

        const held = await heldInDrb(tree, 'docs', 'sheets', 'five')
        expect(held).toEqual({
          members: [
            ['docs', 'ready', ['echo']],
            ['sheets', 'ready', ['echo']],
          ],
          done: 'succeeded',
        })
        expect([texts(sheets), texts(docs), texts(mail)]).toEqual([['five'], [], []])

        // A product that needs a static credential cannot be put by a plugin: it says so and is not connected.
        await publish(['mail', 'docs', 'sheets', 'vault'], 'up-platform-3')
        const keyed = await product('vault', 'vault-key')
        const addressed = await s.set(owner('vault'), 'target', text(keyed.target), 'vault-target')
        expect(addressed).toMatchObject({ outcome: 'succeeded' })
        const vault = { name: 'vault', holding: 'plugin:platform/vault' } as unknown as EndpointRef
        const discovery = tree.scope.get(mcpActionDiscoveryKey) as ActionDiscovery<unknown>
        const refused = await discovery.refresh(await loginAccess(tree), {
          ref: vault,
          connectBound: 2000 as Millis,
        })
        expect(refused).toEqual({ failure: { kind: 'config-invalid', item: 'credential' } })
        expect(keyed.calls).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )
})
