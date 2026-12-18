// @module-tag slow
import { randomUUID } from 'node:crypto'
import type { JsonValue } from '@omne-harness/assets'
import { interfaceProtocol } from '@omne-harness/interface-protocol'
import { liveProtocol } from '@omne-harness/live-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { savedLoginProof } from '../r9/support.ts'
import {
  BROWSE,
  BROWSER_HOST,
  browsable,
  browsedEntries,
  browsedOnTheReleaseTree,
  browseScript,
  serveTestSite,
} from '../support/lab-browser.ts'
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

async function browsesTheSite(world: Placed): Promise<unknown> {
  const history = await roundOf(world, world.first, BROWSE)
  expect(history).toContain('ended: completed')
  expect(history).toMatch(/\[image image\/png[^\n]* · model read: original/u)
  return browsedEntries(history)
}

/** The person lists the tabs of the session, hides one and gives it back: the tab's own number is the incarnation's, so it
 *  is left out of what is compared. */
async function personHandlesTheTabs(world: Placed): Promise<unknown> {
  const listed = await world.omne(['list-browser-tabs', '--session', world.first])
  const answer = JSON.parse(listed.stdout) as { body: { tabs: { tab: string }[] } }
  const tab = answer.body.tabs[0]?.tab
  if (tab === undefined) throw new Error(`no tab listed: ${listed.stdout}${listed.stderr}`)
  const done = async (command: string) => {
    const run = await world.omne([command, '--tab', tab])
    if (run.status !== 0) throw new Error(`${command} failed: ${run.stdout}${run.stderr}`)
    return (JSON.parse(run.stdout) as { outcome: string }).outcome
  }
  return {
    tabs: answer.body.tabs.map(({ tab: _tab, ...rest }) => rest),
    hidden: await done('hide-browser-tab'),
    returned: await done('return-browser-tab'),
  }
}

/** The person handles the tabs the agent left open in the browser it just used: the machine runs two browser processes at
 *  most, and each placement's tenant already holds one. */
async function browsesThenThePersonHandles(world: Placed) {
  return { browsed: await browsesTheSite(world), person: await personHandlesTheTabs(world) }
}

describe('what a client sees of the agent using its browser, whichever workers hold the units', () => {
  let site: Awaited<ReturnType<typeof serveTestSite>> | undefined
  let lab: LabDaemon | undefined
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
    'is the same when the agent opens a page, fills and saves it, reads it back and takes a picture, and on the release tree; and when the person then lists the tabs of the session, hides one and gives it back',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      if (lab === undefined || site === undefined) throw new Error('the lab did not start')
      const seen = await underBoth(lab, 'browse', browsesThenThePersonHandles)
      const together = seen.together as { browsed: unknown; person: unknown }
      expect(JSON.stringify(together.browsed)).toContain('Your profile was saved.')
      expect(JSON.stringify(together.browsed)).toContain('[image image/png]')
      expect(together.person).toMatchObject({
        tabs: [{ holder: 'agent' }],
        hidden: 'succeeded',
        returned: 'succeeded',
      })
      expect(seen.apart).toEqual(seen.together)
      expect(await browsedOnTheReleaseTree(site.origin)).toEqual(together.browsed)
    },
  )
})
