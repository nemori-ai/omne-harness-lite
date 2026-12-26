// @module-tag slow
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readJsonText } from '@omne-harness/json-text'
import { userMessageId } from '@omne-harness/session-protocol'
import { askControl } from '../../../src/control-port.ts'
import { socketOf } from '../../../src/daemon-supervision.ts'
import { deriveTransactionDomain } from '../../../src/rows/session-storage/directory.ts'
import { domainRoot } from '../../../src/rows/tenant-assets/host.ts'
import { savedLoginProof } from '../../r9/support.ts'
import {
  eventually,
  place,
  type Placed,
  PLACES,
  roundOf,
  startSlots,
  underBoth,
  until,
} from '../../support/lab-placement.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { readWholeHistory, sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { startGroupFLabDaemon, type GroupFLabDaemon } from './f-support.ts'

const SEARCH_SEED = 'seed-large-history-for-search-gate'
const SEARCH_BURST_A = 'run-search-burst-alpha'
const SEARCH_BURST_B = 'run-search-burst-beta'
const SEARCH_BURST_C = 'run-search-burst-gamma'
const COMPACT_SEED_TOGETHER = 'COMPACT_TARGET_together_seed'
const COMPACT_SEED_APART = 'COMPACT_TARGET_apart_seed'
const COMPACT_OTHER = 'COMPACT_SECOND_seed'
const COMPACT_TAIL = 'COMPACT_TAIL_turn'
const K45_IN_FLIGHT = 'K45_IN_FLIGHT_turn'

function searchCalls(prefix: string) {
  return Array.from({ length: 24 }, (_, index) => ({
    id: `call_${prefix}_${String(index)}`,
    tool: 'Sessions',
    arguments: {
      command: 'search',
      params: { regex: '[a-f][0-9].{10,80}[a-f][0-9]', limit: 20 },
    },
  }))
}

const SCRIPT = {
  steps: [
    {
      when: {
        has: ['Summarize the conversation so far', COMPACT_SEED_TOGETHER],
      },
      say: 'summary together ok',
      delayMs: 8_000,
    },
    {
      when: {
        has: ['Summarize the conversation so far', COMPACT_SEED_APART],
      },
      say: 'summary apart ok',
      delayMs: 8_000,
    },
    {
      when: { has: ['Summarize the conversation so far'] },
      say: 'summary second ok',
      delayMs: 5_000,
    },
    {
      when: { has: [SEARCH_BURST_A], lacks: ['call_burst_a_0'] },
      call: searchCalls('burst_a'),
    },
    { when: { has: [SEARCH_BURST_A, 'call_burst_a_0'] }, say: 'burst a done' },
    {
      when: { has: [SEARCH_BURST_B], lacks: ['call_burst_b_0'] },
      call: searchCalls('burst_b'),
    },
    { when: { has: [SEARCH_BURST_B, 'call_burst_b_0'] }, say: 'burst b done' },
    {
      when: { has: [SEARCH_BURST_C], lacks: ['call_burst_c_0'] },
      call: searchCalls('burst_c'),
    },
    { when: { has: [SEARCH_BURST_C, 'call_burst_c_0'] }, say: 'burst c done' },
    { when: { has: [SEARCH_SEED] }, text: { seed: 11, bytes: 8_000_000 } },
    { when: { has: [COMPACT_SEED_TOGETHER] }, text: { seed: 7, bytes: 450_000 } },
    { when: { has: [COMPACT_SEED_APART] }, text: { seed: 8, bytes: 450_000 } },
    { when: { has: [COMPACT_OTHER] }, text: { seed: 9, bytes: 450_000 } },
    { when: { has: [COMPACT_TAIL] }, text: { seed: 10, bytes: 450_000 } },
    { when: { has: [K45_IN_FLIGHT] }, say: 'k45 late reply', delayMs: 20_000 },
    { when: { has: ['plain-ping'] }, say: 'pong' },
  ],
}

const INPROC_MANIFEST = JSON.stringify({
  schema: 1,
  name: 'inproc-probe',
  summary: 'Archives a session through an in-process protocol call.',
  server: {
    needs: ['inproc'],
    members: [
      { point: 'access.protocols', key: 'inproc/v1', module: 'protocol.js', export: 'make' },
    ],
  },
})

const INPROC_PROTOCOL_JS = `const text = { kind: 'text' }
export function make() {
  return {
    contract: {
      name: 'inproc',
      major: 1,
      operations: {
        archive: {
          effect: 'commit',
          limit: 'small',
          body: { kind: 'object', fields: { target: { rule: text }, controlId: { rule: text } } },
          result: text,
        },
      },
    },
    handlers: {
      async archive(input, { ports }) {
        const ans = await ports.inproc.archive({ target: input.target, controlId: input.controlId })
        return { outcome: 'succeeded', body: JSON.stringify(ans) }
      },
    },
  }
}
`

const stepWhere = (...texts: string[]): number =>
  SCRIPT.steps.findIndex(step => texts.every(text => step.when.has.includes(text)))

/** The last piece is a line the lab is still writing, or nothing: a request line is long and comes in parts. */
function stepCountOf(out: string, stepIndex: number): number {
  return out
    .split('\n')
    .slice(0, -1)
    .filter(line => line.startsWith('{') && line.includes('"kind":"lab-step"'))
    .map(line => JSON.parse(line) as { step?: number | null })
    .filter(record => record.step === stepIndex).length
}

function holdWorkerSlotRequests(
  socketPath: string,
  count: number,
): Array<Readonly<{ release(): void; close(): void }>> {
  return Array.from({ length: count }, () => {
    const req = httpRequest({
      socketPath,
      agent: false,
      path: '/api/identity/v1/register-and-activate',
      method: 'POST',
      headers: {
        host: '127.0.0.1',
        'content-type': 'application/json',
        'transfer-encoding': 'chunked',
        'omne-message-id': randomUUID(),
        'omne-contract-revision': '2',
      },
    })
    req.on('error', () => {})
    req.on('response', res => res.resume())
    req.write('{"x":1')
    req.flushHeaders()
    let ended = false
    return {
      release() {
        if (ended) return
        ended = true
        req.end('}')
      },
      close() {
        req.destroy()
      },
    }
  })
}

function openCatalogStream(
  origin: string,
  proof: string,
  tenantText: string,
  session: string,
): Promise<Readonly<{ kind: 'opened' | 'limited'; close(): void }>> {
  const url = new URL('/api/slash-command/v1/observe-catalog', origin)
  const payload = JSON.stringify({ tenant: tenantText, session })
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: url.hostname,
        port: Number(url.port),
        path: url.pathname,
        method: 'POST',
        agent: false,
        headers: {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(payload)),
          authorization: `Bearer ${proof}`,
          'omne-message-id': randomUUID(),
        },
      },
      res => {
        const contentType = String(res.headers['content-type'] ?? '')
        res.on('error', () => {})
        if (contentType.startsWith('text/event-stream')) {
          res.resume()
          resolve({ kind: 'opened', close: () => req.destroy() })
          return
        }
        let text = ''
        res.setEncoding('utf8').on('data', (chunk: string) => (text += chunk))
        res.on('end', () => {
          void text
          resolve({ kind: 'limited', close: () => req.destroy() })
        })
      },
    )
    req.on('error', reject)
    req.end(payload)
  })
}

async function waitRunCount(world: Placed, session: string, expectedRuns: number): Promise<string> {
  let latest = ''
  await until(
    async () => {
      const page = await readWholeHistory(world.clients(), world.tenant, session)
      const terminals = page.body.entries.filter(entry => entry.kind === 'run.terminal').length
      if (terminals < expectedRuns) return false
      latest = JSON.stringify(page.body.entries)
      return true
    },
    `session ${session} to reach ${String(expectedRuns)} terminal runs`,
  )
  return latest
}

describe('group f placement gaps', () => {
  let lab: GroupFLabDaemon | undefined
  beforeAll(async () => {
    lab = await startGroupFLabDaemon(SCRIPT)
  }, 360_000)
  afterAll(async () => {
    if (lab !== undefined) expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  it(
    'K5-4b counts maxInFlightRequests per worker process so another worker still serves while one worker is full',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const activeLab = lab!
      const held: Array<Readonly<{ release(): void; close(): void }>> = []
      const probeSlot = async (slot: number) => {
        const res = await fetch(`${activeLab.at(slot)}/api/identity/v1/register-and-activate`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'omne-message-id': randomUUID(),
            'omne-contract-revision': '2',
          },
          body: '{}',
        })
        await res.text()
        return { status: res.status, limit: res.headers.get('x-omne-limit') }
      }
      try {
        await startSlots(activeLab.origin, [1, 2])
        held.push(
          ...holdWorkerSlotRequests(socketOf(activeLab.stateRoot, { role: 'worker', slot: 1 }), 64),
          ...holdWorkerSlotRequests(socketOf(activeLab.stateRoot, { role: 'worker', slot: 2 }), 64),
        )
        await until(async () => {
          const [s1, s2] = await Promise.all([probeSlot(1), probeSlot(2)])
          return s1.status === 429 && s2.status === 429
        }, 'slots 1 and 2 to reach maxInFlightRequests=64')
        const fullWorker1 = await probeSlot(1)
        const fullWorker2 = await probeSlot(2)
        const freeWorker3 = await probeSlot(3)
        expect(fullWorker1).toEqual({ status: 429, limit: 'in-flight-requests' })
        expect(fullWorker2).toEqual({ status: 429, limit: 'in-flight-requests' })
        expect(freeWorker3.status).not.toBe(429)
        expect(freeWorker3.limit).toBeNull()
      } finally {
        for (const item of held) item.release()
        await until(
          async () => (await probeSlot(1)).status !== 429 && (await probeSlot(2)).status !== 429,
          'workers 1 and 2 to drain held requests',
        ).catch(() => undefined)
        for (const item of held) item.close()
      }
    },
  )

  it(
    'K5-1 counts the perLogin observation limit of 64 per worker process: a full worker refuses the next one while another still opens',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const world = await place(lab!, 'apart', 'obs-limit')
      const proof = savedLoginProof(world.cli)
      const opened: Array<Readonly<{ kind: 'opened' | 'limited'; close(): void }>> = []
      const open = async (session: string) => {
        const one = await openCatalogStream(world.lab.origin, proof, world.tenant, session)
        opened.push(one)
        return one.kind
      }
      try {
        const onFirst: string[] = []
        for (let i = 0; i < 65; i += 1) onFirst.push(await open(world.first))
        const onSecond = await open(world.second)
        expect({
          opened: onFirst.filter(kind => kind === 'opened').length,
          sixtyFifth: onFirst.at(-1),
          onSecond,
        }).toEqual({ opened: 64, sixtyFifth: 'limited', onSecond: 'opened' })
      } finally {
        for (const item of opened) item.close()
      }
    },
  )

  it(
    'K5-2 enforces the per-tenant concurrent history search gate across sessions on different workers',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const sendPrompt = async (world: Placed, session: string, text: string) => {
        const id = randomUUID()
        const inputId = `in-${id}`
        const parsed = readJsonText(
          JSON.stringify({
            id: await userMessageId(inputId),
            role: 'user',
            blocks: [
              { kind: 'text', id: 'b1', visibility: { toHuman: true, toModel: true }, text },
            ],
          }),
          {
            maxBytes: 65_536,
            maxDepth: 16,
            maxItems: 64,
            maxMembers: 32,
            maxStringLength: 65_536,
            maxNumberLength: 64,
          },
        )
        if (parsed.kind !== 'ok') throw new Error(parsed.kind)
        const sent = await world.clients().session['send-input']({
          tenant: tenantOf(world.tenant),
          session: sessionRef(session),
          acceptId: `acc-${id}`,
          inputId,
          message: parsed.value,
        } as never)
        expect(sent.outcome, JSON.stringify(sent)).toBe('succeeded')
      }
      // Three runs of eight tool calls each: a gate the workers share holds up to 24 searches, more than it lets
      // run and queue; a gate of each worker would see at most the eight of one run, and never says limited.
      const seen = await underBoth(lab!, 'search-gate', async world => {
        const created = await world.omne(
          ['create-session', '--definition', 'general-purpose'],
          world.placement === 'together' ? 1 : 2,
        )
        const third = (created.result?.['body'] as { session?: string } | undefined)?.session
        if (third === undefined) throw new Error(`no third session: ${created.stdout}`)
        await roundOf(world, world.first, SEARCH_SEED)
        await roundOf(world, world.first, SEARCH_SEED)
        await roundOf(world, world.first, SEARCH_SEED)
        await Promise.all([
          sendPrompt(world, world.first, SEARCH_BURST_A),
          sendPrompt(world, world.second, SEARCH_BURST_B),
          sendPrompt(world, third, SEARCH_BURST_C),
        ])
        const entries = await Promise.all([
          waitRunCount(world, world.first, 4),
          waitRunCount(world, world.second, 1),
          waitRunCount(world, third, 1),
        ])
        const combined = entries.join('\n')
        return {
          anyLimited: combined.includes('limited') || combined.includes('too many'),
        }
      })
      expect(seen.together).toEqual({ anyLimited: true })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K4-1 compacts a session only once even when another worker runs its compaction pump',
    { tags: ['slow'], timeout: 360_000 },
    async () => {
      const historyOf = async (world: Placed, session: string) =>
        (await world.omne(['read-history', '--session', session])).stdout.split('\n')
      const waitCliRuns = async (world: Placed, session: string, expectedRuns: number) =>
        until(
          async () =>
            (await historyOf(world, session)).filter(line =>
              /run\.terminal: .* ended: /u.test(line),
            ).length >= expectedRuns,
          `session ${session} to reach ${String(expectedRuns)} terminal runs`,
          120_000,
        )
      const compactionsOf = async (world: Placed, session: string) =>
        (await historyOf(world, session)).filter(line => /message\.compaction:/u.test(line)).length
      const runOne = async (placement: 'together' | 'apart', seedWord: string) => {
        const activeLab = lab!
        const world = await place(activeLab, placement, 'compact')
        const tenant = tenantOf(world.tenant)
        for (let idx = 0; idx < 4; idx += 1) await roundOf(world, world.first, seedWord)
        await roundOf(world, world.first, COMPACT_TAIL)
        for (let idx = 0; idx < 4; idx += 1) await roundOf(world, world.second, COMPACT_OTHER)
        await roundOf(world, world.second, COMPACT_TAIL)
        const before = [
          await compactionsOf(world, world.first),
          await compactionsOf(world, world.second),
        ]

        const [compactFirst, compactSecond] = await Promise.all([
          world.clients().session['compact-session']({
            tenant,
            session: sessionRef(world.first),
            controlId: `k41-compact-first-${placement}`,
          }),
          world.clients().session['compact-session']({
            tenant,
            session: sessionRef(world.second),
            controlId: `k41-compact-second-${placement}`,
          }),
        ])
        expect(compactFirst.outcome, JSON.stringify(compactFirst)).toBe('succeeded')
        expect(compactSecond.outcome, JSON.stringify(compactSecond)).toBe('succeeded')

        await Promise.all([waitCliRuns(world, world.first, 6), waitCliRuns(world, world.second, 6)])
        return [
          (await compactionsOf(world, world.first)) - (before[0] ?? 0),
          (await compactionsOf(world, world.second)) - (before[1] ?? 0),
        ]
      }

      expect(await runOne('together', COMPACT_SEED_TOGETHER)).toEqual([1, 1])
      expect(await runOne('apart', COMPACT_SEED_APART)).toEqual([1, 1])
    },
  )

  it(
    'K4-6 applies a control-port row swap to every worker process rather than only worker-1',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const activeLab = lab!
      const swapped = await askControl(activeLab.stateRoot, {
        op: 'swap',
        row: 'usage-access',
        directory: activeLab.unmountedUsageDir,
      })
      expect(swapped.at(-1)).toMatchObject({
        kind: 'result',
        outcome: 'swapped',
        row: 'usage-access',
      })
      try {
        const seen = await underBoth(activeLab, 'swap-usage', async world => {
          const ran = await world.omne(
            [
              'query-usage',
              '--since',
              '2020-01-01T00:00:00Z',
              '--before',
              '2030-01-01T00:00:00Z',
              '--zone',
              'UTC',
            ],
            PLACES[world.placement].second,
          )
          return { unmounted: ran.status !== 0 }
        })
        expect(seen.together).toEqual({ unmounted: true })
        expect(seen.apart).toEqual(seen.together)
      } finally {
        const restored = await askControl(activeLab.stateRoot, {
          op: 'swap',
          row: 'usage-access',
          directory: activeLab.shippedUsageDir,
        })
        expect(restored.at(-1)).toMatchObject({
          kind: 'result',
          outcome: 'swapped',
          row: 'usage-access',
        })
      }
    },
  )

  it(
    'K8-2 routes in-process protocol calls through the unit gate to the session holder',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const seen = await underBoth(lab!, 'inproc-gate', async world => {
        const tenant = tenantOf(world.tenant)
        const published = await uploadPlugin(world.clients().assets, tenant, 'inproc-probe', {
          'plugin.json': INPROC_MANIFEST,
          'protocol.js': INPROC_PROTOCOL_JS,
        })
        expect(published.outcome, JSON.stringify(published)).toBe('succeeded')

        const callArchive = async (target: string, controlId: string) => {
          const res = await fetch(`${world.lab.origin}/api/inproc/v1/archive`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${savedLoginProof(world.cli)}`,
              'omne-acting-tenant': world.tenant,
              'omne-message-id': randomUUID(),
            },
            body: JSON.stringify({ target, controlId }),
          })
          return { status: res.status, text: await res.text() }
        }

        await until(
          async () => (await callArchive(world.first, 'ctrl-inproc-1')).status === 200,
          'inproc/v1 protocol to mount',
        )
        const reply = await callArchive(world.first, 'ctrl-inproc-1')
        const inner = JSON.parse(JSON.parse(reply.text).body) as {
          outcome: string
          value?: { outcome?: string }
        }
        const archivedCount = async () => {
          const archived = await world.clients().session['list-archived-sessions']({
            tenant,
            cursor: null,
            limit: 10 as never,
          })
          return archived.outcome === 'succeeded' ? archived.body.sessions.length : -1
        }
        return {
          inProcessOutcome: inner.value?.outcome ?? inner.outcome,
          archivedCount: await eventually(archivedCount, count => count === 1, 4000),
        }
      })
      expect(seen.together).toEqual({ inProcessOutcome: 'succeeded', archivedCount: 1 })
      expect(seen.apart).toEqual(seen.together)
    },
  )

  it(
    'K6-5 cleans leftover staging directories and settles unfinished call ledgers left by slots beyond the configured worker count',
    { tags: ['slow'], timeout: 120_000 },
    async () => {
      const activeLab = lab!
      const world = await place(activeLab, 'apart', 'k65')
      const activePkgRoot = domainRoot(join(activeLab.stateRoot, 'assets'), {
        scope: { kind: 'tenant', tenant: world.tenant },
        transactionDomain: deriveTransactionDomain(world.tenant),
      })
      const activeStagingFile = join(
        activePkgRoot,
        '.staging-3',
        'abandoned-op',
        'files',
        'SKILL.md',
      )
      const retiredTenantStagingFile = join(
        activePkgRoot,
        '.staging-4',
        'abandoned-op',
        'files',
        'SKILL.md',
      )
      mkdirSync(dirname(activeStagingFile), { recursive: true })
      writeFileSync(activeStagingFile, 'leftover on slot 3 before first open\n')
      mkdirSync(dirname(retiredTenantStagingFile), { recursive: true })
      writeFileSync(retiredTenantStagingFile, 'leftover on retired slot 4\n')

      const pid3Startup = activeLab
        .out()
        .split('\n')
        .filter(line => line.startsWith('{') && line.includes('"startup-result"'))
        .map(
          line =>
            JSON.parse(line) as {
              children?: Array<{ role: string; slot?: number; pid: number }>
            },
        )
        .at(-1)
      let pid3 =
        pid3Startup?.children?.find(child => child.role === 'worker' && child.slot === 3)?.pid ?? 0
      for (const line of activeLab.out().split('\n')) {
        const started = /"kind":"child-(restarted|started)"/.test(line)
        if (started && line.includes('"slot":3')) {
          pid3 = Number((JSON.parse(line) as { pid?: number }).pid ?? pid3)
        }
      }
      expect(pid3).toBeGreaterThan(0)
      const beforeLines = activeLab.out().split('\n').length
      process.kill(pid3, 'SIGKILL')
      await until(
        () =>
          activeLab
            .out()
            .split('\n')
            .slice(beforeLines)
            .some(
              line =>
                line.includes('"kind":"child-restarted"') &&
                line.includes('"slot":3') &&
                line.includes('"accepting":true'),
            ),
        'worker-3 to restart for k65 staging recovery',
      )
      await roundOf(world, world.second, 'plain-ping')

      const retiredLines = readFileSync(activeLab.retiredLedgerFile, 'utf8')
        .trim()
        .split('\n')
        .map(line => JSON.parse(line) as { at?: string })
      expect(existsSync(activeStagingFile)).toBe(false)
      expect({
        retiredStagingCleaned:
          !existsSync(activeLab.retiredStagingFile) && !existsSync(retiredTenantStagingFile),
        retiredLedgerSettled: retiredLines.some(line => line.at === 'settled'),
      }).toEqual({
        retiredStagingCleaned: true,
        retiredLedgerSettled: true,
      })
    },
  )

  it(
    'K4-5 probe: recovers a newly-registered tenant session without client contact when its worker falls',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const activeLab = lab!
      const k45Step = stepWhere(K45_IN_FLIGHT)
      const beforeSteps = stepCountOf(activeLab.out(), k45Step)
      const world = await place(activeLab, 'apart', 'k45')
      const sent = await world.omne(
        ['send-input', '--session', world.second, '--text', K45_IN_FLIGHT],
        3,
      )
      expect(sent.status, sent.stderr).toBe(0)
      await until(
        () => stepCountOf(activeLab.out(), k45Step) >= beforeSteps + 1,
        'k45 slow model step to start on worker-3',
      )

      const startup = activeLab
        .out()
        .split('\n')
        .filter(line => line.startsWith('{') && line.includes('"startup-result"'))
        .map(
          line =>
            JSON.parse(line) as {
              children?: Array<{ role: string; slot?: number; pid: number }>
            },
        )
        .at(-1)
      let worker3Pid =
        startup?.children?.find(child => child.role === 'worker' && child.slot === 3)?.pid ?? 0
      for (const line of activeLab.out().split('\n')) {
        const started = /"kind":"child-(restarted|started)"/.test(line)
        if (started && line.includes('"slot":3')) {
          worker3Pid = Number((JSON.parse(line) as { pid?: number }).pid ?? worker3Pid)
        }
      }
      expect(worker3Pid).toBeGreaterThan(0)

      const beforeK45Kill = activeLab.out().split('\n').length
      process.kill(worker3Pid, 'SIGKILL')
      await until(
        () =>
          activeLab
            .out()
            .split('\n')
            .slice(beforeK45Kill)
            .some(
              line =>
                line.includes('"kind":"child-restarted"') &&
                line.includes('"slot":3') &&
                line.includes('"accepting":true'),
            ),
        'worker-3 to restart and accept',
      )
      await new Promise(done => setTimeout(done, 6000))
      const page = await readWholeHistory(world.clients(), world.tenant, world.second)
      const terminals = page.body.entries.filter(entry => entry.kind === 'run.terminal')
      expect(terminals.length).toBeGreaterThanOrEqual(1)
    },
  )

  it(
    'K7-1 keeps running tenant jobs untouched when the storage directory is momentarily unreachable during a beat',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const activeLab = lab!
      const world = await place(activeLab, 'apart', 'k71')
      const accountMark = (JSON.parse(world.tenant) as { account: string }).account
      const stoppedCount = (): number =>
        `${activeLab.out()}\n${activeLab.err()}`
          .split('\n')
          .filter(line => line.includes('tenant job stopped:') && line.includes(accountMark)).length
      const startedCount = (): number =>
        `${activeLab.out()}\n${activeLab.err()}`
          .split('\n')
          .filter(line => line.includes('tenant job started:') && line.includes(accountMark)).length

      await until(() => startedCount() > 0, 'tenant jobs to start on holder')
      await new Promise(done => setTimeout(done, 1500))
      expect(stoppedCount()).toBe(0)

      const startup = activeLab
        .out()
        .split('\n')
        .filter(line => line.startsWith('{') && line.includes('"startup-result"'))
        .map(line => JSON.parse(line) as { children?: Array<{ role: string; pid: number }> })
        .at(-1)
      const storagePid = startup?.children?.find(child => child.role === 'storage')?.pid ?? 0
      expect(storagePid).toBeGreaterThan(0)

      process.kill(storagePid, 'SIGKILL')
      await until(
        () =>
          activeLab
            .out()
            .split('\n')
            .some(
              line =>
                line.includes('"kind":"child-restarted"') &&
                line.includes('"role":"storage"') &&
                line.includes('"accepting":true'),
            ),
        'storage child to restart and accept',
      )
      await new Promise(done => setTimeout(done, 1500))
      expect(stoppedCount()).toBe(0)
    },
  )
})
