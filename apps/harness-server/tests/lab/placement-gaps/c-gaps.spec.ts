// @module-tag slow
import { interfaceProtocol } from '@omne-harness/interface-protocol'
import { mcpProtocol } from '@omne-harness/mcp-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testAuthServer } from '../../rows/mcp/auth-server.ts'
import { modernPeer, testPeer, type ModernPeer, type TestPeer } from '../../rows/mcp/peer.ts'
import {
  eventually,
  type LabDaemon,
  place,
  type Placed,
  roundOf,
  startLabDaemon,
  underBoth,
  until,
} from '../../support/lab-placement.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { protocolTransport, savedCredentials, tenantOf } from '../../support/protocol-clients.ts'
import {
  CLOCK_FILES,
  drbsCall,
  FAULTY_FILES,
  jsonBoolean,
  linesWith,
  ONE_PIXEL,
  openClientPluginWatch,
  registerMcpEndpoint,
  writeSetting,
} from './c-support.ts'

const K19_PROMPT = 'k1_9 configure desk'
const K24_PRIME = 'k2_4 prime vault'
const K24_CALL = 'k2_4 call vault'
const K36_PROMPT = 'k3_6 inspect clock'
const K37_STRIKES = 'k3_7 trip strikes'
const K38_HOLD = 'k3_8 hold four'
const K38_FIFTH = 'k3_8 fifth look'
const K39_MAKE = 'k3_9 make drb'
const K39_SHOW = 'k3_9 show drb'

const strikeCalls = Array.from({ length: 10 }, (_, index) => ({
  id: `call_k37_strike_${String(index + 1)}`,
  tool: 'Tools',
  arguments: {
    command: 'execute',
    intent: 'trip plugin strike',
    params: { name: 'faulty__boom', command: 'run', arguments: {} },
  },
}))

const holdLookCalls = [1, 2, 3, 4].map(index => ({
  id: `call_k38_hold_${String(index)}`,
  tool: 'AppView',
  arguments: { command: 'look', params: { page: `hold-${String(index)}`, theme: 'dark' } },
}))

const SCRIPT = {
  follow: {
    prefix: 'k37probe_',
    after: Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => {
        const n = String(index + 1)
        return [
          `k37probe_ask_${n}`,
          {
            call: [
              {
                id: `k37probe_done_${n}`,
                tool: 'Tools',
                arguments: {
                  command: 'execute',
                  intent: 'probe boom on session worker',
                  params: { name: 'faulty__boom', command: 'run', arguments: {} },
                },
              },
            ],
          },
        ]
      }).concat(
        Array.from({ length: 30 }, (_, index) => {
          const n = String(index + 1)
          return [`k37probe_done_${n}`, { say: `probed ${n}.` }] as never
        }),
      ),
    ),
  },
  steps: [
    {
      when: { has: [K19_PROMPT], lacks: ['call_k19_cfg'] },
      call: [
        {
          id: 'call_k19_cfg',
          tool: 'OmneExtensions',
          arguments: {
            command: 'configure',
            params: {
              id: 'cfg-k1-9',
              category: 'mcp',
              name: 'desk',
              item: 'program-calls',
              value: true,
            },
          },
        },
      ],
    },
    { when: { has: [K19_PROMPT, 'call_k19_cfg'] }, say: 'k1_9 done.' },
    {
      when: { has: [K24_PRIME], lacks: ['call_k24_prime'] },
      call: [
        {
          id: 'call_k24_prime',
          tool: 'Tools',
          arguments: {
            command: 'execute',
            intent: 'prime adoption cache before secret is written',
            params: { name: 'mcp__vault', command: 'echo', arguments: { text: 'before' } },
          },
        },
      ],
    },
    { when: { has: [K24_PRIME, 'call_k24_prime'], lacks: [K24_CALL] }, say: 'k2_4 primed.' },
    {
      when: { has: [K24_CALL], lacks: ['call_k24_after'] },
      call: [
        {
          id: 'call_k24_after',
          tool: 'Tools',
          arguments: {
            command: 'execute',
            intent: 'call vault after secret is written',
            params: { name: 'mcp__vault', command: 'echo', arguments: { text: 'after' } },
          },
        },
      ],
    },
    { when: { has: [K24_CALL, 'call_k24_after'] }, say: 'k2_4 called.' },
    {
      when: { has: [K36_PROMPT], lacks: ['call_k36_show'] },
      call: [
        {
          id: 'call_k36_show',
          tool: 'OmneExtensions',
          arguments: { command: 'show', params: { category: 'plugin', name: 'clock' } },
        },
        {
          id: 'call_k36_impact',
          tool: 'OmneExtensions',
          arguments: {
            command: 'impact',
            params: { category: 'plugin', name: 'clock', change: 'disable' },
          },
        },
      ],
    },
    { when: { has: [K36_PROMPT, 'call_k36_show'] }, say: 'k3_6 done.' },
    {
      when: { has: [K37_STRIKES], lacks: ['call_k37_strike_1'] },
      call: strikeCalls,
    },
    { when: { has: [K37_STRIKES, 'call_k37_strike_1'] }, say: 'k3_7 tripped.' },
    {
      when: { has: [K38_HOLD], lacks: ['call_k38_hold_1'] },
      call: holdLookCalls,
    },
    { when: { has: [K38_HOLD, 'call_k38_hold_1'] }, say: 'k3_8 held.' },
    {
      when: { has: [K38_FIFTH], lacks: ['call_k38_fifth'] },
      call: [
        {
          id: 'call_k38_fifth',
          tool: 'AppView',
          arguments: { command: 'look', params: { page: 'after-cancel', theme: 'dark' } },
        },
      ],
    },
    { when: { has: [K38_FIFTH, 'call_k38_fifth'] }, say: 'k3_8 fifth done.' },
    {
      when: { has: [K39_MAKE], lacks: ['call_k39_make'] },
      call: [
        {
          id: 'call_k39_make',
          tool: 'DRB',
          arguments: {
            command: 'create',
            intent: 'bind mail thread',
            params: {
              title: 'poster',
              purpose: 'follow mail thread',
              scope: '',
              members: [
                {
                  ref: { kind: 'mcp.endpoint', identity: 'mail', scope: { thread: 't-42' } },
                  role: { name: 'thread', purpose: 'mail thread' },
                },
              ],
              request: 'make-k3-9',
              use: true,
            },
          },
        },
      ],
    },
    { when: { has: [K39_MAKE, 'call_k39_make'], lacks: [K39_SHOW] }, say: 'k3_9 made.' },
    {
      when: { has: [K39_SHOW], lacks: ['call_k39_show'] },
      call: [
        {
          id: 'call_k39_show',
          tool: 'DRB',
          arguments: { command: 'show', intent: 'inspect drb member', params: {} },
        },
      ],
    },
    { when: { has: [K39_SHOW, 'call_k39_show'] }, say: 'k3_9 shown.' },
  ],
}

describe('group c placement gaps (plugin, assets, mcp, governance, interface)', () => {
  let vaultPeer: TestPeer
  let mailPeer: ModernPeer
  let authServer: Awaited<ReturnType<typeof testAuthServer>>
  let lab: LabDaemon

  beforeAll(async () => {
    vaultPeer = await testPeer([{ name: 'echo', description: 'Echoes text.', answer: 'echo' }], {
      bearer: 'sk-vault-good',
    })
    mailPeer = await modernPeer([], {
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
    authServer = await testAuthServer()
    lab = await startLabDaemon({ prefix: 'lab-c-gaps', script: SCRIPT })
  }, 240_000)

  afterAll(async () => {
    expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
    await Promise.all([vaultPeer.close(), mailPeer.close(), authServer.close()])
  }, 60_000)

  it.fails(
    'K1-9: delivers an observe-assets changed frame when a session tool writes a tenant setting on another worker',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await underBoth(lab, 'k1-9', async world => {
        const tenant = tenantOf(world.tenant)
        await registerMcpEndpoint(world, 'desk', 'none', vaultPeer.target)
        await writeSetting(
          world,
          { kind: 'asset', category: 'tool', name: 'OmneExtensions' },
          'configure',
          { kind: 'permission', pick: 'auto' },
          'allow-ext-configure',
        )
        const stop = new AbortController()
        let frames = 0
        const stream = world
          .clients()
          .assets.observe['observe-assets']({ tenant }, { signal: stop.signal })
        const watching = (async () => {
          for (;;) {
            const next = await stream.next()
            if (next.done === true) return
            frames += 1
          }
        })()
        try {
          await new Promise(done => setTimeout(done, 400))
          frames = 0
          const history = await roundOf(world, world.first, K19_PROMPT)
          await until(() => frames > 0, 'observe-assets frame', 3_000).catch(() => undefined)
          return {
            wrote: history.includes('written. settings shows the value now.'),
            observedChangedFrame: frames > 0,
          }
        } finally {
          stop.abort()
          await watching.catch(() => undefined)
        }
      })
      expect(seen.together).toEqual({ wrote: true, observedChangedFrame: true })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it.fails(
    'K2-4: invalidates a session worker MCP adoption cache when a static secret is written on the tenant holder',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const seen = await underBoth(lab, 'k2-4', async world => {
        const tenant = tenantOf(world.tenant)
        const mcp = createClient(
          mcpProtocol,
          protocolTransport(world.lab.origin, savedCredentials(world.cli)),
        )
        await registerMcpEndpoint(world, 'vault', 'static', vaultPeer.target)
        await writeSetting(
          world,
          { kind: 'asset', category: 'mcp', name: 'vault' },
          'invoke',
          { kind: 'permission', pick: 'auto' },
          'allow-vault-invoke',
        )
        await roundOf(world, world.first, K24_PRIME)
        await writeSetting(
          world,
          { kind: 'asset', category: 'mcp', name: 'vault' },
          'credential',
          { kind: 'secret', secret: 'sk-vault-good' },
          'set-vault-secret',
        )
        const refreshed = await mcp['refresh-endpoint']({ tenant, name: 'vault' })
        expect(refreshed).toMatchObject({ outcome: 'succeeded', body: { refreshed: 'published' } })
        const after = await roundOf(world, world.first, K24_CALL)
        return { echoed: after.includes('echo answered after') }
      })
      expect(seen.together, JSON.stringify(seen.together)).toEqual({ echoed: true })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-6: lets OmneExtensions in a session read client-reported plugin points held on the tenant holder',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await underBoth(lab, 'k3-6', async world => {
        const tenant = tenantOf(world.tenant)
        const watch = await openClientPluginWatch(world, 'desk-k3-6')
        try {
          const published = await uploadPlugin(world.clients().assets, tenant, 'clock', CLOCK_FILES)
          expect(published.outcome, JSON.stringify(published)).toBe('succeeded')
          let version = ''
          await until(async () => {
            const found = (await watch.wanted()).find(item => item.name === 'clock')
            if (found === undefined) return false
            version = found.version
            return true
          }, 'clock to appear in wanted')
          await watch.reportLoaded([{ name: 'clock', version, state: 'loaded', reason: null }])
          const history = await roundOf(world, world.first, K36_PROMPT)
          return {
            noClientConnected: history.includes('no client is connected'),
            inEffectInShow: history.includes('shell.pages') && history.includes('in effect'),
          }
        } finally {
          await watch.close()
        }
      })
      expect(seen.together).toEqual({ noClientConnected: false, inEffectInShow: true })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-7: shows a plugin halted by consecutive guest failures on another worker as stopped in asset show',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'k3-7', async world => {
        const tenant = tenantOf(world.tenant)
        const published = await uploadPlugin(world.clients().assets, tenant, 'faulty', FAULTY_FILES)
        expect(published.outcome, JSON.stringify(published)).toBe('succeeded')
        await writeSetting(
          world,
          { kind: 'asset', category: 'plugin', name: 'faulty' },
          'invoke',
          { kind: 'permission', pick: 'auto' },
          'allow-faulty-invoke',
        )
        let probe = 0
        let lastProbe = ''
        await until(
          async () => {
            probe += 1
            lastProbe = await roundOf(world, world.first, `k37probe_ask_${String(probe)}`)
            return lastProbe.includes('guest_threw_marker')
          },
          'faulty__boom to execute on the session worker',
          20_000,
        ).catch(error => {
          throw new Error(`${String(error)} | lastProbe: ${lastProbe.slice(-500)}`)
        })
        await roundOf(world, world.first, K37_STRIKES)
        const described = await world.clients().assets['describe-asset']({
          tenant,
          category: 'plugin',
          name: 'faulty',
        })
        if (described.outcome !== 'succeeded') throw new Error(JSON.stringify(described))
        return {
          places: described.body.effect?.places.map(place => ({
            point: place.point,
            standing: place.standing,
            says: place.says,
          })),
        }
      })
      expect(seen.together).toMatchObject({
        places: [
          expect.objectContaining({
            point: 'tool.entry-sources',
            standing: 'not in effect',
          }),
        ],
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-8: releases the tenant interface inspection quota on the holder when a cross-worker AppView call is cancelled',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await underBoth(lab, 'k3-8', async world => {
        const tenant = tenantOf(world.tenant)
        const client = createClient(
          interfaceProtocol,
          protocolTransport(world.lab.origin, savedCredentials(world.cli)),
        )
        const stop = new AbortController()
        const heldPages: string[] = []
        const ends: string[] = []
        // Like a client of the protocol, the stand-in opens again after any end but a denial.
        const answering = (async () => {
          while (!stop.signal.aborted) {
            const frames = client.observe['observe-requests'](
              { tenant, client: 'stand-in' },
              { signal: stop.signal },
            )
            for (;;) {
              const next = await frames.next()
              if (next.done === true) {
                ends.push(JSON.stringify(next.value))
                break
              }
              if (next.value.page.startsWith('hold-')) {
                heldPages.push(next.value.page)
                continue
              }
              await client.deliver({
                tenant,
                client: 'stand-in',
                request: next.value.request,
                result: { kind: 'image', bytes: ONE_PIXEL, width: 1, height: 1 },
              })
            }
            if (ends.at(-1)?.includes('"denied"') === true) return
            await new Promise(done => setTimeout(done, 200))
          }
        })().catch((error: unknown) => {
          ends.push(`failed: ${String(error)}`)
        })
        try {
          // The observer reaches the tenant holder some time after it opens: a look answered by it says it is there.
          let probed = ''
          await until(async () => {
            probed = await roundOf(world, world.first, K38_FIFTH)
            return probed.includes('done AppView look page="after-cancel"')
          }, 'the stand-in client to observe on the tenant holder').catch(async error => {
            const holders = JSON.stringify(await world.holders())
            throw new Error(
              `${String(error)} (${world.placement} ${holders}; stand-in ends ${JSON.stringify(ends)}) | ${probed.slice(-1200)}`,
            )
          })
          if (ends.length > 0)
            console.info(`K3-8 ${world.placement}: stand-in reopened after ${JSON.stringify(ends)}`)
          const sent = await world.omne([
            'send-input',
            '--session',
            world.first,
            '--text',
            K38_HOLD,
          ])
          expect(sent.status, sent.stderr).toBe(0)
          await until(() => heldPages.length === 4, 'four held looks to reach the client')
          const archived = await world.omne(['archive-session', '--session', world.first])
          expect(archived.status, archived.stderr).toBe(0)
          await until(async () => {
            const text = (await world.omne(['read-history', '--session', world.first])).stdout
            return text.includes('run.terminal:')
          }, 'archived session run to reach terminal')
          const fifth = await eventually(
            () => roundOf(world, world.second, K38_FIFTH),
            text => !text.includes('reason=too-many'),
            10_000,
            300,
          )
          return {
            fifthDone: fifth.includes('done AppView look page="after-cancel"'),
            tooMany: fifth.includes('reason=too-many'),
          }
        } finally {
          stop.abort()
          await answering.catch(() => undefined)
        }
      })
      expect(seen.together).toEqual({ fifthDone: true, tooMany: false })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K3-9: includes watching standing on an mcp.endpoint DRB member when inspected from a non-holder session worker',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const seen = await underBoth(lab, 'k3-9', async world => {
        const tenant = tenantOf(world.tenant)
        const mcp = createClient(
          mcpProtocol,
          protocolTransport(world.lab.origin, savedCredentials(world.cli)),
        )
        await registerMcpEndpoint(world, 'mail', 'none', mailPeer.target)
        await writeSetting(
          world,
          { kind: 'asset', category: 'mcp', name: 'mail' },
          'program-calls',
          { kind: 'ordinary', value: jsonBoolean(true) as never },
          'allow-mail-programs',
        )
        const refreshed = await mcp['refresh-endpoint']({ tenant, name: 'mail' })
        expect(refreshed).toMatchObject({ outcome: 'succeeded', body: { refreshed: 'published' } })
        const made = await roundOf(world, world.first, K39_MAKE)
        expect(made).toContain('done DRB create')
        const listed = await drbsCall(world, 'list', { state: 'open', text: '', limit: 10 })
        const drb = (listed.body['drbs'] as readonly Readonly<{ id: string }>[] | undefined)?.[0]
          ?.id
        if (typeof drb !== 'string') throw new Error(JSON.stringify(listed))
        await until(async () => {
          const shown = await drbsCall(world, 'show', { drb })
          const member = (shown.body['members'] as readonly Record<string, any>[] | undefined)?.[0]
          return member?.['changes']?.['standing']?.['state'] === 'watching'
        }, 'tenant holder mcp-notification to mark mail watching')
        const history = await roundOf(world, world.first, K39_SHOW)
        const toolLine = linesWith(history, '"members"').at(-1) ?? ''
        const parsed = JSON.parse(toolLine.slice(toolLine.indexOf('{'))) as {
          members: readonly Readonly<{ changes?: Record<string, unknown> }>[]
        }
        return { changes: parsed.members[0]?.changes }
      })
      expect(seen.together).toMatchObject({
        changes: {
          state: 'observable',
          standing: { state: 'watching' },
        },
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it.fails(
    'K4-4: lets two tenants held on different workers begin OAuth MCP connections concurrently without port 8788 collision',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const connectPair = async (
        firstPlacement: 'together' | 'apart',
        secondPlacement: 'together' | 'apart',
        tag: string,
      ) => {
        const firstTenant = await place(lab, firstPlacement, `${tag}-x`)
        const secondTenant = await place(lab, secondPlacement, `${tag}-y`)
        const mcpOf = (world: Placed) =>
          createClient(
            mcpProtocol,
            protocolTransport(world.lab.origin, savedCredentials(world.cli)),
          )
        const mcpX = mcpOf(firstTenant)
        const mcpY = mcpOf(secondTenant)
        await registerMcpEndpoint(firstTenant, 'desk', 'oauth', authServer.target)
        await registerMcpEndpoint(secondTenant, 'desk', 'oauth', authServer.target)
        try {
          const begunX = await mcpX['begin-connect']({
            tenant: tenantOf(firstTenant.tenant),
            name: 'desk',
          })
          const begunY = await mcpY['begin-connect']({
            tenant: tenantOf(secondTenant.tenant),
            name: 'desk',
          }).catch((error: unknown) => ({
            outcome: 'failed',
            reason: error instanceof Error ? error.message : String(error),
          }))
          return [begunX.outcome, begunY.outcome]
        } finally {
          await mcpX
            .disconnect({ tenant: tenantOf(firstTenant.tenant), name: 'desk' })
            .catch(() => undefined)
          await mcpY
            .disconnect({ tenant: tenantOf(secondTenant.tenant), name: 'desk' })
            .catch(() => undefined)
          await fetch('http://127.0.0.1:8788/callback?state=cleanup').catch(() => undefined)
        }
      }
      const together = await connectPair('together', 'together', 'k4-4-same')
      expect(together).toEqual(['succeeded', 'succeeded'])
      const apart = await connectPair('together', 'apart', 'k4-4-split')
      expect(apart).toEqual(together)
    },
  )
})
