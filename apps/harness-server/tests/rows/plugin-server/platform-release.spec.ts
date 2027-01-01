// @module-tag slow
// C503 (X01, X02) on the release tree: a platform with several products, each an MCP endpoint at its own service.
// Held by the tenant or put by one plugin, each product has its own permission and its own credential, one denied
// leaves the others, and a third is one more endpoint. A product a plugin puts hangs both on the plugin the tenant
// holds: the permission is one more gate of that plugin and the credential one more of its secrets.
import { afterEach, describe, expect, it } from 'vitest'
import type { ActionDiscovery, EndpointRef, Millis } from '@omne-harness/mcp-contract'
import { mcpActionDiscoveryKey } from '@omne-harness/mcp-cordis-contract/cordis'
import { loginAccess } from '../../model/public-stream-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { gateInForce } from '../../support/gate-in-force.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { nextCallOf, settled } from '../../support/tools-flow.ts'
import { plannedSession, ran, setEndpointGate } from '../drb-resources/mail-tree.ts'
import { drbsAs } from '../drb-resources/person.ts'
import { testPeer, type TestPeer } from '../mcp/peer.ts'
import { command, type PlannedCall, plannedModel } from '../../support/planned-model.ts'

const peers: TestPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

const calling = (name: string, text: string): PlannedCall =>
  command(
    'Tools',
    'execute',
    { name: `mcp__${name}`, command: 'echo', arguments: { text } },
    'test call',
  )
const texts = (peer: TestPeer) => peer.calls.map(call => call.text)

/** A call that outlasts the wait of Tools ends its round as pending, or with its slot not yet confirmed; the agent then reads it again, and so does this. */
function through(step: (call: PlannedCall) => Promise<string>) {
  const pending = (answer: string): PlannedCall | undefined => {
    const next = nextCallOf(answer)
    return next === undefined ? undefined : command('Tools', next.command, next.params, 'test call')
  }
  return async (call: PlannedCall) => {
    let answer = await step(call)
    for (let turn = 0; turn < 8; turn += 1) {
      const again = pending(answer)
      if (again === undefined) break
      answer = await step(again)
    }
    return answer
  }
}

/** A product's own service; with a key it answers only requests that carry that key. */
async function product(name: string, key?: string) {
  const actions = [{ name: 'echo', description: `Echoes in ${name}.`, answer: 'echo' } as const]
  const peer = await testPeer(actions, key === undefined ? {} : { bearer: key })
  peers.push(peer)
  return peer
}

type Owner =
  | Readonly<{ kind: 'asset'; category: 'mcp' | 'plugin'; name: string }>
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
    adopted: async (owner: Owner, item: string) =>
      gateInForce(await read(owner, item)) !== undefined,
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
      const options = { script: plannedModel, permission: 'bypass-permissions' }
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

        const step = through((await plannedSession(tree)).step)
        expect(await step(calling('mail', 'one'))).toContain('echo answered one')
        expect(await step(calling('docs', 'two'))).toContain('echo answered two')
        expect([texts(mail), texts(docs)]).toEqual([['one'], ['two']])

        // One product is denied: it is not called, and the other is as it was.
        await setEndpointGate(tree, 'mail', 'deny')
        expect(await step(calling('mail', 'three'))).toContain('does not allow it')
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
    'put by one plugin: each product has its own permission and, when it signs in with a key, its own credential; an agent calls them through those; one denied leaves the others; a third is added and one taken away by the plugin alone; a disabled plugin takes them all away',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const [mail, docs, sheets] = [
        await product('mail', 'mail-key'),
        await product('docs'),
        await product('sheets'),
      ]
      const options = { script: plannedModel, permission: 'bypass-permissions' }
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
                  auth: name === 'mail' ? 'static' : 'none',
                },
              })),
            },
          })
        const publish = async (products: readonly string[], operation: string) => {
          const files = { 'plugin.json': manifest(products) }
          const made = await uploadPlugin(s.assets, s.tenant, 'platform', files, operation)
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        }
        /** The plugin as the asset the tenant holds: the permission and the credential of each product hang on it. */
        const held = { kind: 'asset', category: 'plugin', name: 'platform' } as const
        const own = (name: string) =>
          ({
            kind: 'independent',
            providerId: 'plugin:platform',
            definitionId: `mcp:${name}`,
          }) as const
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
          const written = await s.set(own(name), 'target', text(peer.target), `${name}-target`)
          expect(written, `the address of ${name}`).toMatchObject({ outcome: 'succeeded' })
          return refreshed(name)
        }
        const read = async (items: readonly string[]) => {
          const found: string[] = []
          for (const item of items) found.push(await s.kindOf(held, item))
          return found
        }
        /** The kinds as they are once they can be read: a permission whose basis is being read answers so for a moment. */
        const kinds = (items: readonly string[]) =>
          settled(
            tree,
            `the items ${items.join(', ')} to be read`,
            () => read(items),
            found => !found.includes('basis-unavailable'),
          )
        /** Governance adopts the gates of a version a moment after it is published: until then nothing is in force at them. */
        const adopted = (items: readonly string[]) =>
          settled(
            tree,
            `the gates ${items.join(', ')} to be adopted`,
            async () => {
              for (const item of items) if (!(await s.adopted(held, item))) return false
              return true
            },
            all => all,
          )
        const gate = async (name: string, pick: 'deny' | 'ask' | 'auto') => {
          const item = `mcp-${name}-invoke`
          const value = { kind: 'permission', pick } as const
          const written = await s.set(held, item, value, `${name}-gate-${pick}`)
          expect(written, `the gate of ${name}`).toMatchObject({ outcome: 'succeeded' })
        }
        const secret = (key: string) => ({ kind: 'secret', secret: key }) as const

        await publish(['mail', 'docs'], 'up-platform-1')
        await adopted(['mcp-mail-invoke', 'mcp-docs-invoke'])
        // Each product has one permission; the one that signs in with a key has its credential, the other has none.
        expect(
          await kinds([
            'mcp-mail-invoke',
            'mcp-docs-invoke',
            'mcp-mail-credential',
            'mcp-docs-credential',
          ]),
        ).toEqual(['permission', 'permission', 'secret', 'not-visible'])
        // Without its credential the keyed product is not connected and its service is not asked.
        await s.set(own('mail'), 'target', text(mail.target), 'mail-target')
        const discovery = tree.scope.get(mcpActionDiscoveryKey) as ActionDiscovery<unknown>
        const mailRef = { name: 'mail', holding: 'plugin:platform/mail' } as unknown as EndpointRef
        const before = await discovery.refresh(await loginAccess(tree), {
          ref: mailRef,
          connectBound: 2000 as Millis,
        })
        expect('failure' in before, JSON.stringify(before)).toBe(true)
        expect(mail.calls).toEqual([])
        const kept = await s.set(held, 'mcp-mail-credential', secret('mail-key'), 'mail-credential')
        expect(kept, 'the credential of mail').toMatchObject({ outcome: 'succeeded' })
        await refreshed('mail')
        await connect('docs', docs)

        // An agent calls each through its own permission.
        const step = through((await plannedSession(tree)).step)
        expect(await step(calling('mail', 'one'))).toContain('echo answered one')
        expect(await step(calling('docs', 'two'))).toContain('echo answered two')
        expect([texts(mail), texts(docs)]).toEqual([['one'], ['two']])

        // One product is denied: it is not called, and the other is as it was.
        await gate('mail', 'deny')
        expect(await step(calling('mail', 'three'))).toContain('does not allow it')
        expect(await step(calling('docs', 'four'))).toContain('echo answered four')
        expect([texts(mail), texts(docs)]).toEqual([['one'], ['two', 'four']])

        // A third product: the plugin names it; what the person set for the first two stays.
        await publish(['mail', 'docs', 'sheets'], 'up-platform-2')
        await adopted(['mcp-mail-invoke', 'mcp-docs-invoke', 'mcp-sheets-invoke'])
        await connect('sheets', sheets)
        expect(await step(calling('sheets', 'five'))).toContain('echo answered five')
        expect(await step(calling('mail', 'six'))).toContain('does not allow it')
        await gate('mail', 'auto')
        expect(await step(calling('mail', 'seven'))).toContain('echo answered seven')
        expect(texts(mail)).toEqual(['one', 'seven'])

        const inDrb = await heldInDrb(tree, 'docs', 'sheets', 'eight')
        expect(inDrb).toEqual({
          members: [
            ['docs', 'ready', ['echo']],
            ['sheets', 'ready', ['echo']],
          ],
          done: 'succeeded',
        })

        // The credential of one product is its own: a wrong one closes that product and no other.
        await s.set(held, 'mcp-mail-credential', secret('docs-key'), 'mail-credential-wrong')
        expect(await step(calling('mail', 'nine'))).not.toContain('echo answered')
        expect(await step(calling('docs', 'ten'))).toContain('echo answered ten')
        expect(texts(mail)).toEqual(['one', 'seven'])

        // A product the plugin no longer names takes its permission away with it.
        await publish(['mail', 'sheets'], 'up-platform-3')
        await adopted(['mcp-mail-invoke', 'mcp-sheets-invoke'])
        expect(
          await kinds(['mcp-docs-invoke', 'mcp-sheets-invoke', 'mcp-mail-credential']),
        ).toEqual(['not-visible', 'permission', 'secret'])
        expect(await step(calling('docs', 'eleven'))).not.toContain('echo answered')
        expect(texts(docs)).toEqual(['two', 'four', 'ten'])

        // The plugin disabled: none of its products is called.
        await ran(tree, ['asset', 'disable', 'plugin:platform'])
        expect(await step(calling('sheets', 'twelve'))).not.toContain('echo answered')
        expect(texts(sheets)).toEqual(['five', 'eight'])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'put by one plugin, in a session that asks: the call of a product waits for a card that names the gate of that product, and goes out once the person lets it through',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const docs = await product('docs')
      const options = { script: plannedModel, permission: 'auto_permission' }
      const exitCode = await onReleaseTree(options, async tree => {
        const s = settingsOf(tree)
        const files = {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'platform',
            summary: 'A platform with one product.',
            server: {
              members: [
                {
                  point: 'mcp.endpoints',
                  key: 'docs',
                  data: { name: 'docs', transport: 'streamable-http', auth: 'none' },
                },
              ],
            },
          }),
        }
        const made = await uploadPlugin(s.assets, s.tenant, 'platform', files, 'up-platform-1')
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        const own = {
          kind: 'independent',
          providerId: 'plugin:platform',
          definitionId: 'mcp:docs',
        } as const
        const held = { kind: 'asset', category: 'plugin', name: 'platform' } as const
        await settled(
          tree,
          'the gate of docs to be adopted',
          () => s.adopted(held, 'mcp-docs-invoke'),
          found => found,
        )
        await s.set(own, 'target', text(docs.target), 'docs-target')
        const discovery = tree.scope.get(mcpActionDiscoveryKey) as ActionDiscovery<unknown>
        const ref = { name: 'docs', holding: 'plugin:platform/docs' } as unknown as EndpointRef
        await settled(
          tree,
          'the product docs to connect',
          async () =>
            discovery.refresh(await loginAccess(tree), { ref, connectBound: 10_000 as Millis }),
          answer => 'ok' in answer && answer.ok.kind === 'published',
        )
        const { session, send, ended } = await plannedSession(tree)
        await send([calling('docs', 'one')])
        const card = await pendingCard(tree, session, 'the call of the product')
        expect(card.question).toMatchObject({
          kind: 'release',
          target: { tool: 'mcp__docs', command: 'echo' },
          gateTitle: 'docs：调用这个接入点的动作',
        })
        expect(docs.calls).toEqual([])
        await answerCard(tree, card, ['--option', 'allow-once'], 'allow-docs')
        await ended()
        expect(texts(docs)).toEqual(['one'])
      })
      expect(exitCode).toBe(0)
    },
  )
})
