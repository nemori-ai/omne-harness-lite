// @module-tag slow
// A conversation goes on in one worker while a client reads the tenant from the one that owns it. Its steps commit in the
// domain of the tenant: what they do not touch says nothing, and what does change is still told.
import { canvasProtocol } from '@omne-harness/canvas-protocol'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { mcpProtocol } from '@omne-harness/mcp-protocol'
import { notificationProtocol } from '@omne-harness/notification-protocol'
import { scheduleProtocol } from '@omne-harness/schedule-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { testPeer, type TestPeer } from '../rows/mcp/peer.ts'
import {
  place,
  roundOf,
  startLabDaemon,
  stopped,
  type LabDaemon,
  type Placed,
} from '../support/lab-placement.ts'
import { protocolTransport, savedCredentials, tenantOf } from '../support/protocol-clients.ts'
import { pollUntil } from '../support/poll.ts'
import { registerMcpEndpoint, writeSetting } from './placement-gaps/c-support.ts'

const STEPS = 12
const callOf = (step: number) => `call_step_${String(step).padStart(2, '0')}`
const LAST = callOf(STEPS - 1)
const [WRITES, CALLS_ON] = ['建一份，再问问店', '再问问关着的']

const ask = (name: string) => ({
  tool: 'Tools',
  arguments: {
    command: 'execute',
    intent: 'ask an endpoint',
    params: { name: `mcp__${name}`, command: 'echo', arguments: { text: 'open?' } },
  },
})
const makeDrb = {
  tool: 'DRB',
  arguments: {
    command: 'create',
    intent: 'keep what belongs together',
    params: { title: '另一处建的', purpose: '', scope: '', members: [], request: 'made-elsewhere' },
  },
}

const SCRIPT = {
  usage: true,
  steps: [
    ...Array.from({ length: STEPS }, (_, step) => ({
      when: { has: ['连走多步', ...(step === 0 ? [] : [callOf(step - 1)])], lacks: [callOf(step)] },
      delayMs: 400,
      call: [
        {
          id: callOf(step),
          tool: 'Files',
          arguments: { command: 'list', params: { path: '.' } },
        },
      ],
    })),
    { when: { has: [LAST], lacks: [WRITES] }, say: '走完了。' },
    {
      when: { has: [WRITES], lacks: ['call_shop'] },
      call: [
        { id: 'call_drb', ...makeDrb },
        { id: 'call_shop', ...ask('shop') },
      ],
    },
    { when: { has: ['call_shop'], lacks: [CALLS_ON] }, say: '建了，也问了。' },
    {
      when: { has: [CALLS_ON], lacks: ['call_shut'] },
      call: [{ id: 'call_shut', ...ask('shut') }],
    },
    { when: { has: ['call_shut'], lacks: [] }, say: '没人应。' },
  ],
}

let lab: LabDaemon | undefined
let shop: TestPeer
beforeAll(async () => {
  shop = await testPeer([{ name: 'echo', description: 'Echoes text.', answer: 'echo' }])
  lab = await startLabDaemon({
    prefix: 'lab-work-elsewhere',
    script: SCRIPT,
    serveArgs: ['--readiness-timeout-ms', '300000'],
  })
}, 360_000)
afterAll(async () => {
  if (lab !== undefined) expect(await lab.stop(), stopped(lab)).toBe(0)
  await shop.close()
}, 60_000)

type Frames = AsyncIterator<unknown>

const settled = () => new Promise(done => setTimeout(done, 1_500))
const clientOver = (world: Placed) =>
  protocolTransport(world.lab.origin, savedCredentials(world.cli))

/** Each page that watches the tenant, and how often it was told to read again. */
function watched(world: Placed) {
  const stop = new AbortController()
  const tenant = tenantOf(world.tenant)
  const over = clientOver(world)
  const at = { signal: stop.signal }
  const pages: Readonly<Record<string, Frames>> = {
    canvas: createClient(canvasProtocol, over).observe['observe-changes']({ tenant }, at),
    drbs: createClient(drbProtocol, over).observe.changed({ tenant }, at),
    mcp: createClient(mcpProtocol, over).observe['observe-endpoints']({ tenant }, at),
    notification: createClient(notificationProtocol, over).observe['observe-changes'](
      { tenant },
      at,
    ),
    schedule: createClient(scheduleProtocol, over).observe['observe-jobs']({ tenant }, at),
  }
  const told: Record<string, number> = {}
  const reads: Record<string, () => unknown> = {}
  for (const [page, frames] of Object.entries(pages)) {
    told[page] = 0
    void (async () => {
      while ((await frames.next()).done !== true) {
        told[page] = (told[page] ?? 0) + 1
        reads[page]?.()
      }
    })().catch(() => undefined)
  }
  const since = (before: Readonly<Record<string, number>>) =>
    Object.fromEntries(
      Object.entries(told).map(([page, times]) => [page, times - (before[page] ?? 0)]),
    )
  return { told, reads, since, stop: () => stop.abort() }
}

const NOTHING = { canvas: 0, drbs: 0, mcp: 0, notification: 0, schedule: 0 }

it(
  'a conversation in another worker tells no page to read again, whatever its steps; what it writes, the endpoint it reached and the one it did not are told, and reading them tells no page',
  { tags: ['slow'], timeout: 120_000 },
  async () => {
    const world = await place(lab!, 'apart', 'elsewhere')
    for (const [name, target] of [
      ['shop', shop.target],
      ['shut', 'http://127.0.0.1:9/mcp'],
    ] as const) {
      await registerMcpEndpoint(world, name, 'none', target)
      const asset = { kind: 'asset', category: 'mcp', name } as const
      const allowed = { kind: 'permission', pick: 'auto' } as const
      await writeSetting(world, asset, 'invoke', allowed, `allow-${name}`)
    }
    await roundOf(world, world.second, '先走一轮')
    const pages = watched(world)
    try {
      await pollUntil(
        'each page to be told once',
        () => Object.values(pages.told),
        told => told.every(times => times > 0),
      )
      await settled()
      const before = { ...pages.told }
      await roundOf(world, world.first, '连走多步')
      await settled()
      expect(pages.since(before)).toEqual(NOTHING)

      const page = createClient(mcpProtocol, clientOver(world))
      const tenant = tenantOf(world.tenant)
      const stood: Record<string, string> = {}
      pages.reads['mcp'] = () => {
        for (const name of ['shop', 'shut'])
          void page['read-endpoint']({ tenant, name }).then(
            answer => {
              if (answer.outcome === 'succeeded')
                stood[name] = answer.body.endpoint.connection.state
            },
            () => undefined,
          )
      }
      await roundOf(world, world.first, WRITES)
      await pollUntil(
        'the pages to be told of the DRB and to read the endpoint as reached',
        () => [pages.since(before)['drbs'], stood['shop']],
        ([drbs, at]) => drbs !== 0 && at === 'ready',
      )
      expect(pages.since(before)).toMatchObject({ canvas: 0, schedule: 0 })
      await roundOf(world, world.first, CALLS_ON)
      await pollUntil(
        'the page to read that the other endpoint is lost',
        () => stood['shut'],
        at => at === 'lost',
      )
      await settled()
      const after = { ...pages.told }
      await settled()
      expect(pages.since(after)).toEqual(NOTHING)
    } finally {
      pages.stop()
    }
  },
)

/** What the list of the tenant says a session is at, read only when the server says the list changed. */
function listedLifecycle(world: Placed, session: string) {
  const stop = new AbortController()
  const tenant = tenantOf(world.tenant)
  const page = createClient(sessionProtocol, clientOver(world))
  const frames = page.observe['observe-sessions']({ tenant }, { signal: stop.signal })
  const seen: Array<Readonly<{ lifecycle: string; at: number }>> = []
  const count = { told: 0 }
  void (async () => {
    while ((await frames.next()).done !== true) {
      count.told += 1
      const answer = await page['list-sessions']({ tenant, cursor: null, conversations: true })
      if (answer.outcome !== 'succeeded') continue
      const lifecycle = answer.body.sessions.find(item => item.session === session)?.lifecycle
      if (lifecycle !== undefined && lifecycle !== seen.at(-1)?.lifecycle)
        seen.push({ lifecycle, at: performance.now() })
    }
  })().catch(() => undefined)
  return { seen, count, stop: () => stop.abort() }
}

it(
  'the list of the sessions follows one that another worker runs: it is told when the work begins and when it stops, and not at each step',
  { tags: ['slow'], timeout: 120_000 },
  async () => {
    const world = await place(lab!, 'apart', 'listed')
    const list = listedLifecycle(world, world.first)
    try {
      await pollUntil(
        'the list to be read at rest',
        () => list.seen.map(each => each.lifecycle),
        seen => seen.at(-1) === 'dormant',
      )
      await settled()
      const before = list.count.told
      await roundOf(world, world.first, '连走多步')
      await settled()
      expect(list.seen.map(each => each.lifecycle).slice(-3)).toEqual([
        'dormant',
        'active',
        'dormant',
      ])
      expect(list.count.told - before).toBeLessThan(STEPS)
    } finally {
      list.stop()
    }
  },
)
