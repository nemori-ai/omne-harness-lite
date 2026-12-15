// @module-tag slow
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { browserTestPage } from '@omne-harness/execution-environment-contract/testing'
import type { JsonValue } from '@omne-harness/assets'
import { interfaceProtocol } from '@omne-harness/interface-protocol'
import { liveProtocol } from '@omne-harness/live-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { savedLoginProof } from '../r9/support.ts'
import {
  roundOf,
  startLabDaemon,
  underBoth,
  until,
  type LabDaemon,
  type Placed,
} from '../support/lab-placement.ts'
import { startLiveUpstream, type LiveUpstreamDouble } from '../support/live-upstream.ts'
import { uploadPlugin } from '../support/plugin-packages.ts'
import { protocolTransport, savedCredentials, tenantOf } from '../support/protocol-clients.ts'
import { releaseDistribution } from '../support/release-tree.ts'

const WORDS = '把这句话答了 diff'
const GLANCE = '看一眼窗口 diff'
const ONE_PIXEL = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  each => each.charCodeAt(0),
)
const look = { command: 'look', params: { page: 'notes', theme: 'dark' } }
const SCRIPT = {
  steps: [
    { when: { has: [WORDS] }, say: '答了。' },
    {
      when: { has: [GLANCE], lacks: ['call_lab_look'] },
      call: [{ id: 'call_lab_look', tool: 'AppView', arguments: look }],
    },
    { when: { has: [GLANCE, 'call_lab_look'] }, say: '看到了。' },
  ],
}

const INTAKE_SOURCE = 'notes.screen'
const INTAKE_MANIFEST = JSON.stringify({
  schema: 1,
  name: 'notes',
  summary: 'Hands one entry into a live call through a tenant protocol.',
  server: {
    needs: ['intake'],
    members: [
      {
        point: 'live.intake-sources',
        key: INTAKE_SOURCE,
        module: 'source.js',
        export: 'source',
      },
      {
        point: 'access.protocols',
        key: 'notes-intake/v1',
        module: 'protocol.js',
        export: 'make',
      },
    ],
  },
})

const INTAKE_SOURCE_JS = `export function source() {
  return {
    name: '${INTAKE_SOURCE}',
    label: 'Screen',
    enabled: false,
    async pull({ cursor }) { return { cursor } },
  }
}
`

const INTAKE_PROTOCOL_JS = `const text = { kind: 'text' }
export function make() {
  return {
    contract: {
      name: 'notes-intake',
      major: 1,
      operations: {
        give: {
          effect: 'commit',
          limit: 'small',
          body: { kind: 'object', fields: { to: { rule: text }, request: { rule: text }, words: { rule: text } } },
          result: text,
        },
      },
    },
    handlers: {
      async give(input, { ports }) {
        const ans = await ports.intake.give({
          source: '${INTAKE_SOURCE}',
          session: input.to,
          entry: { text: input.words },
          request: input.request,
        })
        return { outcome: 'succeeded', body: JSON.stringify(ans) }
      },
    },
  }
}
`

const linesWith = (history: string, ...words: readonly string[]): string[] =>
  history.split('\n').filter(line => words.some(word => line.includes(word)))

const objectOf = (entries: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})

async function enableLiveModel(world: Placed): Promise<void> {
  const tenant = tenantOf(world.tenant)
  const assets = world.clients().assets
  const owner = { kind: 'asset', category: 'model-provider', name: 'openai' } as const
  const current = await assets['describe-setting']({ tenant, owner, item: 'model-switches' })
  if (current.outcome !== 'succeeded') throw new Error(`describe-setting: ${current.outcome}`)
  const written = await assets['set-setting']({
    tenant,
    owner,
    item: 'model-switches',
    operation: `live-on-${current.body.item.revision}`,
    expectedRevision: current.body.item.revision,
    value: {
      kind: 'ordinary',
      value: objectOf({
        live: objectOf({ 'gpt-live-1.1': { kind: 'boolean', value: true } }),
      }) as never,
    },
  })
  expect(written).toMatchObject({ outcome: 'succeeded' })
}

async function callPluginGive(
  world: Placed,
  body: Readonly<{ to: string; request: string; words: string }>,
): Promise<Readonly<{ status: number; text: string }>> {
  const res = await fetch(`${world.lab.origin}/api/notes-intake/v1/give`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'omne-message-id': randomUUID(),
      authorization: `Bearer ${savedLoginProof(world.cli)}`,
      'omne-acting-tenant': world.tenant,
    },
    body: JSON.stringify(body),
  })
  return { status: res.status, text: await res.text() }
}

async function plainRound(world: Placed): Promise<unknown> {
  const history = await roundOf(world, world.first, WORDS)
  const listed = await world.omne(['list-sessions'])
  const other = await world.omne(['read-history', '--session', world.second])
  return {
    round: linesWith(history, 'run.terminal', '答了。'),
    listed: [listed.status, listed.result?.['outcome']],
    other: [other.status, other.stdout],
  }
}

async function looksAtTheApp(world: Placed): Promise<unknown> {
  const client = createClient(
    interfaceProtocol,
    protocolTransport(world.lab.origin, savedCredentials(world.cli)),
  )
  const stop = new AbortController()
  const asked: string[] = []
  const frames = client.observe['observe-requests'](
    { tenant: tenantOf(world.tenant), client: 'stand-in' },
    { signal: stop.signal },
  )
  const answering = (async () => {
    for (;;) {
      const next = await frames.next()
      if (next.done === true) return
      asked.push(`${next.value.page} ${next.value.mode.theme}`)
      await client.deliver({
        tenant: tenantOf(world.tenant),
        client: 'stand-in',
        request: next.value.request,
        result: { kind: 'image', bytes: ONE_PIXEL, width: 1, height: 1 },
      })
    }
  })()
  try {
    const history = await roundOf(world, world.first, GLANCE)
    return { asked, round: linesWith(history, 'AppView', 'run.terminal') }
  } finally {
    stop.abort()
    await answering.catch(() => undefined)
  }
}

async function liveIntakeToOpenCall(upstream: LiveUpstreamDouble, world: Placed): Promise<unknown> {
  await enableLiveModel(world)
  const tenant = tenantOf(world.tenant)
  const published = await uploadPlugin(world.clients().assets, tenant, 'notes', {
    'plugin.json': INTAKE_MANIFEST,
    'source.js': INTAKE_SOURCE_JS,
    'protocol.js': INTAKE_PROTOCOL_JS,
  })
  expect(published.outcome, JSON.stringify(published)).toBe('succeeded')

  await until(
    async () =>
      (await callPluginGive(world, { to: world.first, request: 'probe', words: 'probe' }))
        .status === 200,
    'notes-intake/v1 protocol to mount',
  )

  const live = createClient(
    liveProtocol,
    protocolTransport(world.lab.origin, savedCredentials(world.cli)),
  )
  const beforeCount = upstream.made().length
  const offered = await live.offer({
    tenant,
    session: world.first,
    request: 'press-diff-1',
    offer: 'v=0 offer of the device',
    sources: [INTAKE_SOURCE],
  })
  if (offered.outcome !== 'succeeded') throw new Error(`live offer: ${JSON.stringify(offered)}`)
  const { leg } = offered.body

  const stopWatch = new AbortController()
  const seenFrames: unknown[] = []
  const watching = (async () => {
    const stream = live.observe.leg(
      { tenant, session: world.first, leg },
      { signal: stopWatch.signal },
    )
    for (;;) {
      const next = await stream.next()
      if (next.done === true) return
      seenFrames.push(next.value)
    }
  })()

  try {
    await until(() => upstream.made().length > beforeCount, 'live upstream session to open')
    const madeSession = upstream.made()[upstream.made().length - 1]!
    await until(
      () => seenFrames.some(frame => (frame as { kind?: string }).kind === 'answer'),
      'live leg answer frame',
    )

    const firstGive = await callPluginGive(world, {
      to: world.first,
      request: 'g-1',
      words: 'the build is green',
    })
    const duplicateGive = await callPluginGive(world, {
      to: world.first,
      request: 'g-1',
      words: 'the build is green',
    })
    await upstream.hangUp(madeSession.id)
    return {
      firstStatus: firstGive.status,
      firstAnswer: JSON.parse(JSON.parse(firstGive.text).body) as unknown,
      duplicateAnswer: JSON.parse(JSON.parse(duplicateGive.text).body) as unknown,
    }
  } finally {
    stopWatch.abort()
    await watching.catch(() => undefined)
  }
}

describe('what a client sees, whichever workers hold the units', () => {
  let upstream: LiveUpstreamDouble
  let lab: LabDaemon
  beforeAll(async () => {
    upstream = await startLiveUpstream()
    lab = await startLabDaemon({
      prefix: 'lab-placement-diff',
      script: SCRIPT,
      liveUpstreamUrl: upstream.url,
      extraCaCertPath: upstream.certPath,
    })
  }, 240_000)
  afterAll(async () => {
    expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
    await upstream.close()
  }, 60_000)

  it(
    'is the same for a plain round and a listing',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'plain', plainRound)
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'is the same when an agent looks at the app a client of the tenant shows',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'look', looksAtTheApp)
      expect(seen.together).toMatchObject({ asked: ['notes dark'] })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'is the same when a plugin protocol on the tenant holder hands an intake entry into a live call open on another worker',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab, 'live-intake', world =>
        liveIntakeToOpenCall(upstream, world),
      )
      expect(seen.together).toEqual({
        firstStatus: 200,
        firstAnswer: { outcome: 'done', value: null },
        duplicateAnswer: { outcome: 'done', value: null },
      })
      expect(seen.apart).toEqual(seen.together)
    },
  )
})

const BROWSE = '去测试站填资料 diff'
const TAB = 'tab=([0-9a-z]+[.][0-9]+[.][0-9]+)'
const browseScript = (site: string) => ({
  steps: [
    {
      when: { has: [BROWSE], lacks: ['call_lab_open'] },
      call: [
        {
          id: 'call_lab_open',
          tool: 'Browser',
          arguments: { command: 'open', params: { url: `${site}/form` } },
        },
      ],
    },
    {
      when: { has: [BROWSE, 'call_lab_open'], lacks: ['call_lab_act'] },
      captures: { tab: TAB },
      call: [
        {
          id: 'call_lab_act',
          tool: 'Browser',
          arguments: {
            command: 'act',
            params: {
              tab: '{{tab}}',
              steps: [
                { do: 'fill', on: { role: 'textbox', name: 'Name' }, text: 'Ada' },
                { do: 'click', on: { role: 'button', name: 'Save' } },
              ],
            },
          },
        },
      ],
    },
    {
      when: { has: [BROWSE, 'call_lab_act'], lacks: ['call_lab_read'] },
      captures: { tab: TAB },
      call: [
        {
          id: 'call_lab_read',
          tool: 'Browser',
          arguments: { command: 'read', params: { tab: '{{tab}}', what: 'text' } },
        },
      ],
    },
    { when: { has: [BROWSE, 'call_lab_read'] }, say: '填好了。' },
  ],
})

/** The packaged host program of this checkout, the one the browser of the lab runs in. */
const BROWSER_HOST = fileURLToPath(
  new URL(
    `../../../agent-browser/out/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser`,
    import.meta.url,
  ),
)

async function serveTestSite() {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(browserTestPage(new URL(request.url ?? '/', 'http://site').pathname))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

/** A tab names the instance of the tenant's browser that opened it, which differs from run to run. */
const sameTabs = (lines: readonly string[]) =>
  lines.map(line => line.replace(/\b[0-9a-f]{16}([.][0-9]+[.][0-9]+)/gu, '<browser>$1'))

async function browsesTheSite(world: Placed): Promise<unknown> {
  const history = await roundOf(world, world.first, BROWSE)
  return sameTabs(linesWith(history, 'Browser', 'run.terminal'))
}

describe('what a client sees of the agent using its browser, whichever workers hold the units', () => {
  let site: Awaited<ReturnType<typeof serveTestSite>> | undefined
  let lab: LabDaemon | undefined
  const browsable = process.platform === 'darwin' && existsSync(BROWSER_HOST)
  beforeEach(({ skip }) => skip(!browsable, 'the browser host is packaged on macOS only'))
  beforeAll(async () => {
    if (!browsable) return
    site = await serveTestSite()
    const { rows } = releaseDistribution({ permission: 'bypass-permissions' }) as { rows: unknown }
    lab = await startLabDaemon({
      prefix: 'lab-placement-browser',
      script: browseScript(site.origin),
      distribution: { rows },
      settings: { browserHost: BROWSER_HOST },
    })
  }, 240_000)
  afterAll(async () => {
    if (lab !== undefined) expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
    await site?.close()
  }, 60_000)

  it(
    'is the same when the agent opens a page, fills and saves it, and reads it back',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      if (lab === undefined) throw new Error('the lab did not start')
      const seen = await underBoth(lab, 'browse', browsesTheSite)
      expect(JSON.stringify(seen.together)).toContain('Your profile was saved.')
      expect(seen.apart).toEqual(seen.together)
    },
  )
})
