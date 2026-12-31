import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import { userMessageId } from '@omne-harness/session-protocol'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { connectStorage, leaseKeyOf } from '@omne-harness/sqlite-provider'
import { socketOf } from '../../../src/daemon-supervision.ts'
import { SYSTEM_UNIT_DOMAIN, TENANT_UNIT_DOMAIN } from '../../../src/unit-gate.ts'
import { distributionPath, runOmne, savedLoginProof } from '../../r9/support.ts'
import {
  PLACES,
  stableOf,
  until,
  type LabDaemon,
  type Placed,
  type Placement,
  type Scenario,
} from '../../support/lab-placement.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import {
  clientsOver,
  entriesOf,
  protocolTransport,
  readWholeHistory,
  savedCredentials,
  sessionRef,
  tenantOf,
  type HistoryEntry,
} from '../../support/protocol-clients.ts'

export type PushedEntry = Readonly<{ title: string; locator: unknown; body: string }>
export type QueuedPullItem = Readonly<{ id: string; title: string }>

export type GroupEHook = Readonly<{
  host: string
  origin: string
  pushesFor(tag: string): readonly PushedEntry[]
  pullHitsFor(tag: string): number
  enqueuePull(tag: string, id: string, title: string): void
  failCalendarSources(): void
  close(): Promise<void>
}>

export async function startGroupEHook(): Promise<GroupEHook> {
  const pushes = new Map<string, PushedEntry[]>()
  const pulls = new Map<string, QueuedPullItem[]>()
  const pullHits = new Map<string, number>()
  const heldCalendar: ServerResponse[] = []
  let calendarFailed = false

  const server: Server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (req.method === 'POST' && url.startsWith('/push/')) {
      const tag = decodeURIComponent(url.slice('/push/'.length))
      let text = ''
      req.setEncoding('utf8')
      req.on('data', (chunk: string) => {
        text += chunk
      })
      req.on('end', () => {
        const parsed = JSON.parse(text) as readonly PushedEntry[]
        const list = pushes.get(tag) ?? []
        list.push(...parsed)
        pushes.set(tag, list)
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
      })
      return
    }
    if (req.method === 'GET' && url.startsWith('/pull/')) {
      const parsedUrl = new URL(url, 'http://127.0.0.1')
      const tag = decodeURIComponent(parsedUrl.pathname.slice('/pull/'.length))
      pullHits.set(tag, (pullHits.get(tag) ?? 0) + 1)
      const cursorText = parsedUrl.searchParams.get('cursor')
      const offset = cursorText === null || cursorText === '' ? 0 : Number(cursorText)
      const all = pulls.get(tag) ?? []
      const now = new Date(Date.now() - 5_000).toISOString()
      const events = all.slice(offset).map(item => ({
        id: item.id,
        type: 'item',
        subject: null,
        at: now,
        title: item.title,
        body: item.title,
        locator: null,
      }))
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ events, cursor: String(all.length) }))
      return
    }
    if (calendarFailed) {
      res.writeHead(500).end('calendar source down')
      return
    }
    heldCalendar.push(res)
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const host = `127.0.0.1:${String(port)}`
  const origin = `http://${host}`

  return {
    host,
    origin,
    pushesFor: tag => [...(pushes.get(tag) ?? [])],
    pullHitsFor: tag => pullHits.get(tag) ?? 0,
    enqueuePull(tag, id, title) {
      const list = pulls.get(tag) ?? []
      list.push({ id, title })
      pulls.set(tag, list)
    },
    failCalendarSources() {
      calendarFailed = true
      for (const res of heldCalendar.splice(0)) {
        if (!res.headersSent) res.writeHead(500)
        res.end('calendar source down')
      }
    },
    async close() {
      for (const res of heldCalendar.splice(0)) {
        if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/plain' })
        res.end('')
      }
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

export function calendarDistribution(calendarOrigin: string): Readonly<Record<string, unknown>> {
  const origins = Object.fromEntries(
    [
      'https://api.github.com',
      'https://raw.githubusercontent.com',
      'https://www8.cao.go.jp',
      'https://www.opm.gov',
      'https://www.federalregister.gov',
    ].map(source => [source, calendarOrigin]),
  )
  const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as {
    rows: readonly { id: string; plugin: string; config?: Record<string, unknown> }[]
  }
  return {
    rows: bundled.rows.map(row =>
      row.id === 'calendar'
        ? { ...row, config: { supplyRetryMs: 300_000, sourceTestOrigins: origins } }
        : row.id === 'work-unit'
          ? { ...row, config: { ...row.config, tickMs: 1000 } }
          : row,
    ),
  }
}

export async function systemHolderSlot(lab: LabDaemon): Promise<number> {
  const storage = await connectStorage(socketOf(lab.stateRoot, { role: 'storage' }))
  try {
    let owner: string | undefined
    await until(async () => {
      const held = await storage.ownerOf(leaseKeyOf({ kind: 'system' }, SYSTEM_UNIT_DOMAIN))
      owner = held?.live === true ? held.owner : undefined
      return owner !== undefined
    }, 'a worker to hold the system unit')
    const slot = Number(/^worker-(\d+)$/u.exec(owner ?? '')?.[1] ?? '')
    if (!Number.isInteger(slot) || slot < 1)
      throw new Error(`unexpected system holder ${String(owner)}`)
    return slot
  } finally {
    storage.close()
  }
}

export async function createSessionOnSlot(world: Placed, slot?: number): Promise<string> {
  const created = await world.clients(slot).session['create-session']({
    createCallId: randomUUID(),
    definition: 'general-purpose',
    purpose: '',
  } as never)
  if (created.outcome !== 'succeeded')
    throw new Error(`create-session failed: ${JSON.stringify(created)}`)
  return String((created.body as { session: string }).session)
}

export async function placeSlotsFast(
  lab: LabDaemon,
  placement: Placement,
  slots: Readonly<{ tenant: number; first: number; second: number }>,
  name: string,
): Promise<Placed> {
  const cli = join(lab.root, `omne-${name}-${placement}`)
  mkdirSync(cli, { recursive: true })
  const credential = `pw-${randomBytes(8).toString('hex')}`
  const loginIdentifier = `${name}-${placement}-${randomBytes(3).toString('hex')}`
  const anonAtTenant = clientsOver(protocolTransport(lab.at(slots.tenant)))
  const registered = await anonAtTenant.identity['register-and-activate']({
    loginIdentifier,
    credential,
  } as never)
  if (registered.outcome !== 'succeeded')
    throw new Error(`register failed: ${JSON.stringify(registered)}`)
  const issued = await anonAtTenant.identity['issue-login']({
    loginIdentifier,
    credential,
  } as never)
  if (issued.outcome !== 'succeeded') throw new Error(`login failed: ${JSON.stringify(issued)}`)
  const encodedTenant = tenantCodec.encode(issued.body.tenantId)
  if (!encodedTenant.ok) throw new Error('tenant encode failed')
  const tenant = encodedTenant.value
  writeFileSync(
    join(cli, 'login.json'),
    JSON.stringify({ tenantId: tenant, loginProof: issued.body.loginProof }),
  )
  const clients = (slot?: number) =>
    clientsOver(
      protocolTransport(slot === undefined ? lab.origin : lab.at(slot), savedCredentials(cli)),
    )
  const listed = await clients(slots.tenant).session['list-sessions']({
    tenant: tenantOf(tenant),
    cursor: null,
    limit: 10,
  } as never)
  if (listed.outcome !== 'succeeded')
    throw new Error(`list-sessions failed: ${JSON.stringify(listed)}`)
  const worker = (slot: number): string => `worker-${String(slot)}`
  await until(
    async () => (await lab.holderOf(tenant, TENANT_UNIT_DOMAIN)) === worker(slots.tenant),
    `${worker(slots.tenant)} to hold the tenant of ${loginIdentifier}`,
  )
  const createAt = async (slot: number): Promise<string> => {
    const res = await clients(slot).session['create-session']({
      createCallId: randomUUID(),
      definition: 'general-purpose',
      purpose: '',
    } as never)
    if (res.outcome !== 'succeeded')
      throw new Error(`create-session failed: ${JSON.stringify(res)}`)
    return String((res.body as { session: string }).session)
  }
  const first = await createAt(slots.first)
  const second = await createAt(slots.second)
  const holders = async () => ({
    tenant: await lab.holderOf(tenant, TENANT_UNIT_DOMAIN),
    first: await lab.holderOf(tenant, sessionDomainOf(tenant, first)),
    second: await lab.holderOf(tenant, sessionDomainOf(tenant, second)),
  })
  const expected = {
    tenant: worker(slots.tenant),
    first: worker(slots.first),
    second: worker(slots.second),
  }
  const held = await holders()
  if (JSON.stringify(held) !== JSON.stringify(expected))
    throw new Error(`placed ${JSON.stringify(held)}, wanted ${JSON.stringify(expected)}`)
  return {
    placement,
    lab,
    tenant,
    cli,
    first,
    second,
    omne: (args, slot) =>
      runOmne({
        args,
        home: cli,
        server: slot === undefined ? lab.origin : lab.at(slot),
        cwd: lab.root,
        credential,
      }),
    clients,
    holders,
  }
}

export async function fastUnderBoth(
  lab: LabDaemon,
  name: string,
  scenario: Scenario,
): Promise<Readonly<Record<Placement, unknown>>> {
  const seen: Partial<Record<Placement, unknown>> = {}
  for (const placement of ['together', 'apart'] as const) {
    const world = await placeSlotsFast(lab, placement, PLACES[placement], name)
    seen[placement] = stableOf(world, await scenario(world))
  }
  return seen as Record<Placement, unknown>
}

export async function readEntries(
  world: Placed,
  session: string,
): Promise<readonly HistoryEntry[]> {
  return entriesOf(await readWholeHistory(world.clients(), world.tenant, session))
}

export const terminalRuns = (entries: readonly HistoryEntry[]): number =>
  entries.filter(entry => entry.kind === 'run.terminal').length

export const historyHasText = (entries: readonly HistoryEntry[], needle: string): boolean =>
  JSON.stringify(entries).includes(needle)

export async function sendUserInput(world: Placed, session: string, text: string): Promise<void> {
  const key = randomUUID()
  const sent = await world.clients().session['send-input']({
    tenant: tenantOf(world.tenant),
    session: sessionRef(session),
    acceptId: `accept-${key}`,
    inputId: `in-${key}`,
    message: jsonTreeOf({
      id: await userMessageId(`in-${key}`),
      role: 'user',
      blocks: [{ kind: 'text', id: 'b1', visibility: { toHuman: true, toModel: true }, text }],
    }),
  } as never)
  if (sent.outcome !== 'succeeded') throw new Error(`send-input failed: ${JSON.stringify(sent)}`)
}

export async function fastRound(
  world: Placed,
  session: string,
  text: string,
): Promise<readonly HistoryEntry[]> {
  const before = terminalRuns(await readEntries(world, session))
  await sendUserInput(world, session, text)
  let current: readonly HistoryEntry[] = []
  await until(async () => {
    current = await readEntries(world, session)
    return terminalRuns(current) > before
  }, `the run of ${session} to end`)
  return current
}

export async function listBackgroundCallIds(
  world: Placed,
  session: string,
): Promise<readonly string[]> {
  const res = await world.clients().session['list-background-calls']({
    tenant: tenantOf(world.tenant),
    session: sessionRef(session),
  } as never)
  if (res.outcome !== 'succeeded') throw new Error(`list-background-calls failed: ${res.outcome}`)
  const calls = (res.body as { calls?: readonly { producer?: { call?: string } }[] }).calls ?? []
  return calls.flatMap(item =>
    typeof item.producer?.call === 'string' ? [item.producer.call] : [],
  )
}

export async function stopOpenBackgroundCalls(world: Placed, session: string): Promise<void> {
  const calls = await listBackgroundCallIds(world, session).catch(() => [])
  for (const call of calls) {
    await world
      .clients()
      .session['stop-call']({
        tenant: tenantOf(world.tenant),
        session: sessionRef(session),
        controlId: `stop-${randomUUID()}`,
        producer: { kind: 'tool', call },
      } as never)
      .catch(() => undefined)
  }
}

export async function findChildSession(
  world: Placed,
  knownSessions: readonly string[],
): Promise<string | undefined> {
  const res = await world.clients().session['list-sessions']({
    tenant: tenantOf(world.tenant),
    cursor: null,
    limit: 50,
  } as never)
  if (res.outcome !== 'succeeded') return undefined
  const items = (res.body as { sessions?: readonly { session?: string }[] }).sessions ?? []
  const known = new Set(knownSessions)
  return items
    .map(item => item.session)
    .find((id): id is string => typeof id === 'string' && !known.has(id))
}

export type NotificationReply = Readonly<{
  status: number
  outcome: string
  body: Record<string, unknown>
}>

export async function notificationCall(
  world: Placed,
  operation: string,
  body: Readonly<Record<string, unknown>>,
  slot?: number,
): Promise<NotificationReply> {
  const origin = slot === undefined ? world.lab.origin : world.lab.at(slot)
  const res = await fetch(`${origin}/api/notification/v2/${operation}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(world.cli)}`,
      'omne-message-id': randomUUID(),
      'omne-contract-revision': '6',
    },
    body: JSON.stringify({ tenant: world.tenant, ...body }),
  })
  const json = (await res.json()) as { outcome: string; body?: Record<string, unknown> }
  return { status: res.status, outcome: json.outcome, body: json.body ?? {} }
}

export async function installPushChannel(world: Placed, hookHost: string): Promise<void> {
  const manifest = JSON.stringify({
    schema: 1,
    name: 'pusher',
    summary: 'Pushes notifications to the test hook.',
    server: {
      needs: ['outbound'],
      outbound: { hosts: [hookHost] },
      members: [
        {
          point: 'notification.channels',
          key: 'test-push',
          module: 'channel.js',
          export: 'channel',
        },
      ],
    },
  })
  const channelJs = `export function channel() {
  return {
    name: 'test-push',
    label: 'Test push',
    address: { hint: 'tag', accepts: address => address.length > 0 },
    leavesSystem: true,
    defaultMinIntervalMs: 0,
    async deliver({ address, unit, ports }) {
      const entries =
        unit.body.kind === 'single'
          ? [unit.body.entry]
          : unit.body.kind === 'standing'
            ? [{ title: unit.body.item.title, locator: unit.body.item.locator, body: '' }]
            : unit.body.listed ?? []
      const body = JSON.stringify(entries.map(each => ({ title: each.title, locator: each.locator, body: each.body })))
      const sent = await ports.outbound.request({
        method: 'POST',
        host: '${hookHost}',
        path: '/push/' + encodeURIComponent(address),
        body,
      })
      if (sent.outcome === 'done' && sent.value.status === 200) return { kind: 'delivered' }
      return { kind: 'failed', reason: 'push ' + sent.outcome, retryable: true }
    },
  }
}
`
  const published = await uploadPlugin(world.clients().assets, tenantOf(world.tenant), 'pusher', {
    'plugin.json': manifest,
    'channel.js': channelJs,
  })
  if (published.outcome !== 'succeeded')
    throw new Error(`uploadPlugin pusher failed: ${JSON.stringify(published)}`)
  await until(async () => {
    const listed = await notificationCall(world, 'list-channels', {})
    const channels = (listed.body['channels'] ?? []) as readonly { name?: string }[]
    return channels.some(item => item.name === 'test-push')
  }, 'test-push channel to mount')
  const added = await notificationCall(world, 'add-destination', {
    recipient: { kind: 'person' },
    channel: 'test-push',
    address: world.tenant,
    minLevel: 'strong',
  })
  if (added.outcome !== 'succeeded' && added.outcome !== 'no-change')
    throw new Error(`add-destination failed: ${JSON.stringify(added)}`)
}

export async function installPullSource(world: Placed, hookHost: string): Promise<void> {
  const manifest = JSON.stringify({
    schema: 1,
    name: 'feed',
    summary: 'Pulls events from the test hook.',
    server: {
      needs: ['outbound'],
      outbound: {
        hosts: [hookHost],
      },
      members: [
        {
          point: 'notification.sources',
          key: 'feed.items',
          module: 'source.js',
          export: 'source',
        },
      ],
    },
  })
  const sourceJs = `export function source() {
  return {
    name: 'feed.items',
    label: 'Feed',
    types: [{
      name: 'item',
      label: 'Item',
      description: 'An item from the feed.',
      kind: { kind: 'event' },
      subject: { presence: 'none', hint: '' },
      subscribable: ['person', 'agent'],
      nameable: [],
      defaults: { person: 'off', agent: 'off' },
      external: true,
    }],
    pullEveryMs: 1000,
    async pull({ cursor, ports }) {
      const q = cursor === null ? '' : '?cursor=' + encodeURIComponent(cursor)
      const res = await ports.outbound.request({
        method: 'GET',
        host: '${hookHost}',
        path: '/pull/' + encodeURIComponent(${JSON.stringify(world.tenant)}) + q,
      })
      if (res.outcome !== 'done') throw new Error('pull ' + res.outcome + ':' + String(res.reason ?? ''))
      if (res.value.status !== 200) throw new Error('pull status ' + String(res.value.status))
      return JSON.parse(res.value.body)
    },
  }
}
`
  const published = await uploadPlugin(world.clients().assets, tenantOf(world.tenant), 'feed', {
    'plugin.json': manifest,
    'source.js': sourceJs,
  })
  if (published.outcome !== 'succeeded')
    throw new Error(`uploadPlugin feed failed: ${JSON.stringify(published)}`)
  await until(async () => {
    const listed = await notificationCall(world, 'list-sources', {})
    const sources = (listed.body['sources'] ?? []) as readonly { name?: string }[]
    return sources.some(item => item.name === 'feed.items')
  }, 'feed.items source to mount')
  for (const slot of [1, 2, 3] as const) {
    await notificationCall(world, 'list-sources', {}, slot).catch(() => undefined)
  }
}

export function jsonTreeOf(value: unknown): JsonValue {
  const parsed = readJsonText(JSON.stringify(value), {
    maxBytes: 1_048_576,
    maxDepth: 32,
    maxItems: 1024,
    maxMembers: 128,
    maxStringLength: 65_536,
    maxNumberLength: 64,
  })
  if (parsed.kind !== 'ok') throw new Error(`jsonTreeOf failed: ${parsed.kind}`)
  return parsed.value
}

export function workerPidOf(labOut: string, slot: number): number {
  const lines = labOut.split('\n').filter(line => line.trim().startsWith('{'))
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const parsed = JSON.parse(lines[i]!) as {
      kind?: string
      slot?: number
      pid?: number
    }
    const started = parsed.kind === 'child-restarted' || parsed.kind === 'child-started'
    if (started && Number(parsed.slot) === slot) {
      const pid = Number(parsed.pid ?? 0)
      if (Number.isInteger(pid) && pid > 0) return pid
    }
  }
  for (const line of lines) {
    if (!line.includes('"startup-result"')) continue
    const parsed = JSON.parse(line) as {
      children?: readonly { role?: string; slot?: number; pid?: number }[]
    }
    const child = parsed.children?.find(item => item.role === 'worker' && item.slot === slot)
    const pid = Number(child?.pid ?? 0)
    if (Number.isInteger(pid) && pid > 0) return pid
  }
  throw new Error(`no worker pid for slot ${String(slot)}`)
}

export const sleep = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))

/** Far above what an idle machine takes: whoever waits goes on as soon as it holds. */
export const SETTLES_WITHIN_MS = 60_000

export async function settleUntil(holds: () => boolean | Promise<boolean>): Promise<boolean> {
  const deadline = Date.now() + SETTLES_WITHIN_MS
  while (Date.now() < deadline) {
    if (await holds()) return true
    await sleep(100)
  }
  return holds()
}
