// @module-tag slow
// A conversation goes on in one worker while a client reads the tenant from another. Its steps commit in the domain of
// the tenant: what they do not touch says nothing, and what does change is still told.
import { randomUUID } from 'node:crypto'
import { canvasProtocol } from '@omne-harness/canvas-protocol'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { mcpProtocol } from '@omne-harness/mcp-protocol'
import { notificationProtocol } from '@omne-harness/notification-protocol'
import { scheduleProtocol } from '@omne-harness/schedule-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { afterAll, beforeAll, expect, it } from 'vitest'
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
import { jsonObject, jsonString, setOrdinarySetting } from './placement-gaps/b-support.ts'

const STEPS = 12
const callOf = (step: number) => `call_step_${String(step).padStart(2, '0')}`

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
    { when: { has: ['连走多步', callOf(STEPS - 1)], lacks: [] }, say: '走完了。' },
  ],
}

let lab: LabDaemon | undefined
beforeAll(async () => {
  lab = await startLabDaemon({
    prefix: 'lab-work-elsewhere',
    script: SCRIPT,
    serveArgs: ['--readiness-timeout-ms', '300000'],
  })
}, 360_000)
afterAll(async () => {
  if (lab !== undefined) expect(await lab.stop(), stopped(lab)).toBe(0)
}, 60_000)

type Frames = AsyncIterator<unknown>

const settled = () => new Promise(done => setTimeout(done, 1_500))
const clientAt = (world: Placed, slot: number) =>
  protocolTransport(world.lab.at(slot), savedCredentials(world.cli))

/** Each page that watches the tenant from the worker that owns it, and how often it was told to read again. */
function watched(world: Placed) {
  const stop = new AbortController()
  const tenant = tenantOf(world.tenant)
  const over = clientAt(world, 2)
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
  'a conversation in another worker tells no page to read again, whatever its steps; an endpoint that worker cannot reach does, and reading it tells no page',
  { tags: ['slow'], timeout: 120_000 },
  async () => {
    const world = await place(lab!, 'apart', 'elsewhere')
    await roundOf(world, world.second, '先走一轮')
    const tenant = tenantOf(world.tenant)
    const made = await world.clients().assets['create-asset']({
      tenant,
      operation: `create-${randomUUID()}`,
      category: 'mcp',
      name: 'shop',
      body: jsonObject({
        name: jsonString('shop'),
        transport: jsonString('streamable-http'),
        auth: jsonString('none'),
      }) as never,
    })
    expect(made).toMatchObject({ outcome: 'succeeded' })
    const shop = { kind: 'asset', category: 'mcp', name: 'shop' } as const
    await setOrdinarySetting(world, shop, 'target', jsonString('http://127.0.0.1:9/mcp'))
    const pages = watched(world)
    try {
      await pollUntil(
        'each page to be told once',
        () => pages.told,
        told => Object.values(told).every(times => times > 0),
      )
      await settled()
      const before = { ...pages.told }
      await roundOf(world, world.first, '连走多步')
      await settled()
      expect(pages.since(before)).toEqual(NOTHING)

      const page = createClient(mcpProtocol, clientAt(world, 2))
      const stood: unknown[] = []
      pages.reads['mcp'] = () =>
        void page['read-endpoint']({ tenant, name: 'shop' }).then(read => stood.push(read))
      await createClient(mcpProtocol, clientAt(world, 3))['refresh-endpoint']({
        tenant,
        name: 'shop',
      })
      await pollUntil(
        'the page to read that the endpoint is lost',
        () => stood.at(-1),
        read => JSON.stringify(read ?? null).includes('"state":"lost"'),
      )
      await settled()
      const read = { ...pages.told }
      await settled()
      expect(pages.since(read)).toEqual(NOTHING)
    } finally {
      pages.stop()
    }
  },
)
