import type { JsonValue } from '@omne-harness/assets'
import { pluginProtocol, type ReportedPoint } from '@omne-harness/plugin-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { expect } from 'vitest'
import { savedLoginProof } from '../../r9/support.ts'
import { gateInForce } from '../../support/gate-in-force.ts'
import { until, type Placed } from '../../support/lab-placement.ts'
import { protocolTransport, savedCredentials, tenantOf } from '../../support/protocol-clients.ts'

export const ONE_PIXEL = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  each => each.charCodeAt(0),
)

export const SHELL_PAGES_POINT: ReportedPoint = {
  name: 'shell.pages',
  summary: 'Pages drawn in the application shell.',
}

export const CLOCK_FILES: Readonly<Record<string, string>> = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'clock',
    summary: 'Adds a clock page to the shell.',
    client: {
      members: [{ point: 'shell.pages', key: 'clock', module: 'page.js', export: 'page' }],
    },
  }),
  'page.js': 'export function page() { return null }\n',
}

export const FAULTY_FILES: Readonly<Record<string, string>> = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'faulty',
    summary: 'Brings a tool whose calls throw.',
    server: {
      members: [
        { point: 'tool.entry-sources', key: 'faulty__', module: 'tools.js', export: 'tools' },
      ],
    },
  }),
  'tools.js': `export function tools() {
  return {
    tools: {
      boom: {
        summary: 'Throws on every call.',
        params: { type: 'object', properties: {} },
        effect: 'read',
        run: async () => { throw new Error('guest_threw_marker') },
      },
    },
  }
}
`,
}

export const jsonString = (value: string): JsonValue => ({ kind: 'string', value })
export const jsonBoolean = (value: boolean): JsonValue => ({ kind: 'boolean', value })
export const jsonObject = (entries: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})

export const linesWith = (history: string, ...words: readonly string[]): string[] =>
  history.split('\n').filter(line => words.some(word => line.includes(word)))

type Assets = ReturnType<Placed['clients']>['assets']
type SetBody = Parameters<Assets['set-setting']>[0]

export async function writeSetting(
  world: Placed,
  owner: SetBody['owner'],
  item: string,
  value: SetBody['value'],
  operation: string,
): Promise<void> {
  const tenant = tenantOf(world.tenant)
  const { assets } = world.clients()
  let revision = ''
  await until(async () => {
    const described = await assets['describe-setting']({ tenant, owner, item })
    if (described.outcome !== 'succeeded' || described.body.item.kind !== value.kind) return false
    // Before a declaration interprets a permission it says so, and takes no pick.
    if (value.kind === 'permission' && gateInForce(described) === undefined) return false
    revision = described.body.item.revision
    return true
  }, `setting ${item} to be readable as a ${value.kind} item`)
  let written = await assets['set-setting']({
    tenant,
    owner,
    item,
    operation,
    expectedRevision: revision,
    value,
  })
  if (written.outcome === 'uncertain' || written.outcome === 'basis-unavailable')
    written = await assets['set-setting']({
      tenant,
      owner,
      item,
      operation,
      expectedRevision: revision,
      value,
    })
  expect(['succeeded', 'no-change'], JSON.stringify(written)).toContain(written.outcome)
}

export async function registerMcpEndpoint(
  world: Placed,
  name: string,
  auth: 'none' | 'static' | 'oauth',
  target: string,
): Promise<void> {
  const tenant = tenantOf(world.tenant)
  const created = await world.clients().assets['create-asset']({
    tenant,
    operation: `create-mcp-${name}`,
    category: 'mcp',
    name,
    body: jsonObject({
      name: jsonString(name),
      transport: jsonString('streamable-http'),
      auth: jsonString(auth),
    }) as never,
  })
  expect(created.outcome, JSON.stringify(created)).toBe('succeeded')
  await writeSetting(
    world,
    { kind: 'asset', category: 'mcp', name },
    'target',
    { kind: 'ordinary', value: jsonString(target) as never },
    `target-${name}`,
  )
}

export function pluginClientOf(world: Placed) {
  return createClient(
    pluginProtocol,
    protocolTransport(world.lab.origin, savedCredentials(world.cli)),
  )
}

export async function openClientPluginWatch(world: Placed, clientName: string) {
  const tenant = tenantOf(world.tenant)
  const plugin = pluginClientOf(world)
  const stop = new AbortController()
  let changes = 0
  const stream = plugin.observe['observe-wanted'](
    { tenant, side: 'client', client: clientName },
    { signal: stop.signal },
  )
  const loop = (async () => {
    for (;;) {
      const next = await stream.next()
      if (next.done === true) return
      changes += 1
    }
  })()
  await until(async () => {
    const reported = await plugin['report-loaded']({
      tenant,
      client: clientName,
      plugins: [],
      points: [SHELL_PAGES_POINT],
      parts: [],
    }).catch(() => undefined)
    return reported?.outcome === 'succeeded'
  }, `client ${clientName} to be present on observe-wanted`)
  return {
    changes: () => changes,
    async wanted() {
      const listed = await plugin['list-wanted']({ tenant, side: 'client' })
      if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
      return listed.body.plugins
    },
    async reportLoaded(
      plugins: readonly Readonly<{
        name: string
        version: string
        state: 'loaded' | 'failed' | 'held'
        reason: string | null
      }>[],
    ) {
      const reported = await plugin['report-loaded']({
        tenant,
        client: clientName,
        plugins: [...plugins],
        points: [SHELL_PAGES_POINT],
        parts: [],
      })
      expect(reported.outcome, JSON.stringify(reported)).toBe('succeeded')
    },
    async close() {
      stop.abort()
      await loop.catch(() => undefined)
    },
  }
}

export type DrbReply = Readonly<{ outcome: string; body: Record<string, unknown> }>

export async function drbsCall(
  world: Placed,
  operation: string,
  body: Record<string, unknown>,
  revision = 3,
): Promise<DrbReply> {
  const response = await fetch(`${world.lab.origin}/api/drbs/v2/${operation}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(world.cli)}`,
      'omne-message-id': `m-drb-${operation}-${String(Math.random())}`,
      'omne-contract-revision': String(revision),
    },
    body: JSON.stringify({ tenant: world.tenant, ...body }),
  })
  return (await response.json()) as DrbReply
}
