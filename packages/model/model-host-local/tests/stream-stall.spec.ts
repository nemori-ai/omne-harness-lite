// @module-tag slow — starts an openssl child process and a real local HTTPS server, writes a vault
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import type { PiCredentialSlot, PiTransportConfig } from '@omne-harness/pi-ai-transport'
import { createCertificate, startHttpsServer, type HttpsFixture } from './support/https-server.ts'
import {
  assembleLocalHost,
  decoded,
  PLACEHOLDER,
  TRANSPORT_LIMITS,
  isGatewayPath,
} from './support/local-host.ts'
import { LAB_OPENAI, readLabFixture } from './support/lab.ts'

const built = vi.hoisted(
  (): { readonly slots: PiCredentialSlot[]; readonly stalls: (number | undefined)[] } => ({
    slots: [],
    stalls: [],
  }),
)
vi.mock('@omne-harness/pi-ai-transport', async importOriginal => {
  const actual = await importOriginal<typeof import('@omne-harness/pi-ai-transport')>()
  return {
    ...actual,
    createPiTransport: (config: PiTransportConfig) => {
      built.slots.push(config.credential)
      built.stalls.push(config.limits.streamStallTimeoutMs)
      return actual.createPiTransport(config)
    },
  }
})

const STALL_MS = 400
const CASE_TIMEOUT_MS = 30_000

const recorded = readLabFixture(LAB_OPENAI)
const FIRST_EVENT = recorded.stream.slice(0, recorded.stream.indexOf('\n\n') + 2)

type Gateway =
  | 'silent'
  | 'silent-once'
  | 'stops-after-first-event'
  | 'fails-late-once'
  | 'ends-late-once'
  | 'fails-late-after-content'
/** Longer than a batch waits, shorter than the stall: the facts so far are saved while the body is open. */
const PAST_A_BATCH_MS = 250
const UPSTREAM_ERROR =
  'data: {"error":{"code":502,"message":"Provider returned an empty response"}}\n\n'
let gateway: Gateway = 'silent'
const RETRY = { maxAttempts: 2, maxElapsedMs: 30_000, delaysMs: [0], jitter: 0 }

const certificate = createCertificate()
let server: HttpsFixture
let answeredBefore = 0
let directory: string
beforeAll(async () => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), 'model-host-local-stall-')))
  server = await startHttpsServer(certificate, (res, request) => {
    if (!isGatewayPath(request.path)) {
      res.writeHead(404).end()
      return
    }
    if (gateway === 'silent') return
    if (gateway === 'silent-once') {
      if (server.requests.length > answeredBefore + 1)
        res.writeHead(200, { 'content-type': 'text/event-stream' }).end(recorded.stream)
      return
    }
    const first = server.requests.length <= answeredBefore + 1
    if (gateway === 'fails-late-once' || gateway === 'ends-late-once') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      if (!first) {
        res.end(recorded.stream)
        return
      }
      res.write(': waiting\n\n')
      const last = gateway === 'fails-late-once' ? UPSTREAM_ERROR : ''
      setTimeout(() => res.end(last), PAST_A_BATCH_MS)
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(FIRST_EVENT)
    if (gateway === 'fails-late-after-content')
      setTimeout(() => res.end(UPSTREAM_ERROR), PAST_A_BATCH_MS)
  })
})
afterAll(async () => {
  await server.close()
  certificate.dispose()
  rmSync(directory, { recursive: true, force: true })
})

async function stalledCall(label: string, mode: Gateway) {
  gateway = mode
  Object.assign(TRANSPORT_LIMITS, { streamStallTimeoutMs: STALL_MS })
  const local = assembleLocalHost({
    request: recorded.request,
    label,
    directory,
    gateway: { url: server.url, ca: certificate.cert },
    retry: RETRY,
  })
  try {
    const before = server.requests.length
    answeredBefore = before
    const begun = Date.now()
    const { driven } = await local.drive()
    const waited = Date.now() - begun
    const recovery = decoded(
      await local.commands.loadRecovery({ ...local.access, call: local.call }),
    )
    const dispatches = decoded(
      await local.commands.dispatches({ ...local.access, call: local.call }),
    )
    return { local, driven, recovery, dispatches, waited, requests: server.requests.slice(before) }
  } finally {
    await local.close()
  }
}

function endedOf(facts: readonly TransportFact[]) {
  return facts.filter(
    (fact): fact is Extract<TransportFact, { kind: 'ended' }> => fact.kind === 'ended',
  )
}

describe('a gateway that stops sending, through the assembled local send path', () => {
  it(
    'a gateway that never answers is asked twice, and the call fails as upstream-unavailable, stream-stall',
    { tags: ['slow'], timeout: CASE_TIMEOUT_MS },
    async () => {
      const { local, driven, recovery, dispatches, waited, requests } = await stalledCall(
        'stall-silent',
        'silent',
      )

      expect(built.stalls).toContain(STALL_MS)
      expect(waited).toBeGreaterThanOrEqual(2 * STALL_MS - 50)

      expect(requests).toHaveLength(2)
      for (const request of requests)
        expect(request.headers.authorization).toBe(`Bearer ${PLACEHOLDER}`)

      const stalled = {
        kind: 'failed',
        fault: { cause: 'upstream-unavailable', diagnostic: 'stream-stall', upstreamStatus: null },
      }
      const ended = endedOf(local.facts)
      expect(ended.map(fact => fact.termination)).toEqual([stalled, stalled])
      expect(local.facts.at(-1)).toBe(ended[1])
      expect(local.facts.some(fact => fact.kind === 'block-delta')).toBe(false)

      expect(driven).toEqual({ ok: undefined })
      expect(recovery.state).toMatchObject({
        phase: 'settled',
        settlement: { termination: stalled },
        attempts: { allowed: 2, made: 2 },
      })
      expect(dispatches).toHaveLength(2)
      for (const dispatch of dispatches) {
        expect(dispatch).toMatchObject({ firstContent: 'none-proven' })
        expect(dispatch.terminal).toEqual(stalled)
      }
    },
  )

  it(
    'a gateway that is silent once and then answers: the same call is sent again and completes',
    { tags: ['slow'], timeout: CASE_TIMEOUT_MS },
    async () => {
      const { local, driven, recovery, dispatches, requests } = await stalledCall(
        'stall-once',
        'silent-once',
      )

      expect(requests).toHaveLength(2)
      expect(driven).toEqual({ ok: undefined })
      expect(recovery.state).toMatchObject({
        phase: 'settled',
        settlement: { termination: { kind: 'completed' } },
        attempts: { allowed: 2, made: 2 },
      })
      expect(dispatches).toHaveLength(2)
      expect(dispatches[0]).toMatchObject({
        firstContent: 'none-proven',
        terminal: {
          kind: 'failed',
          fault: { cause: 'upstream-unavailable', diagnostic: 'stream-stall' },
        },
      })
      expect(dispatches[1]?.terminal).toMatchObject({ kind: 'completed' })
      const text = local.facts.flatMap(fact => (fact.kind === 'block-delta' ? [fact.delta] : []))
      expect(text.join('')).toContain('visible answer')
    },
  )

  it(
    'a gateway that stops after content fails the call as stream-lost, stream-stall and keeps the content',
    { tags: ['slow'], timeout: CASE_TIMEOUT_MS },
    async () => {
      const { local, driven, recovery, dispatches } = await stalledCall(
        'stall-midstream',
        'stops-after-first-event',
      )
      expect(driven).toEqual({ ok: undefined })

      const ended = endedOf(local.facts)
      expect(ended).toHaveLength(1)
      expect(local.facts.at(-1)).toBe(ended[0])
      expect(ended[0]?.termination).toEqual({
        kind: 'failed',
        fault: { cause: 'stream-lost', diagnostic: 'stream-stall', upstreamStatus: null },
      })
      const text = local.facts.flatMap(fact => (fact.kind === 'block-delta' ? [fact.delta] : []))
      expect(text.join('')).toContain('visible answer')

      expect(recovery.state.phase).toBe('settled')
      if (recovery.state.phase !== 'settled') throw new Error('the call did not settle')
      expect(recovery.state.settlement.termination).toEqual(ended[0]?.termination)
      expect(dispatches[0]?.terminal).toEqual(ended[0]?.termination)
    },
  )

  it.each([
    ['fails-late-once', 'upstream-unavailable'],
    ['ends-late-once', 'stream-lost'],
  ] as const)(
    'a stream that opens, shows nothing past a batch and then fails (%s) is sent again in the same call and completes',
    { tags: ['slow'], timeout: CASE_TIMEOUT_MS },
    async (mode, cause) => {
      const { local, driven, recovery, dispatches, requests } = await stalledCall(
        `late-${mode}`,
        mode,
      )

      expect(driven).toEqual({ ok: undefined })
      expect(dispatches[0]).toMatchObject({
        firstContent: 'none-proven',
        terminal: { kind: 'failed', fault: { cause } },
      })
      expect(requests).toHaveLength(2)
      expect(recovery.state).toMatchObject({
        phase: 'settled',
        settlement: { termination: { kind: 'completed' } },
        attempts: { allowed: 2, made: 2 },
      })
      const text = local.facts.flatMap(fact => (fact.kind === 'block-delta' ? [fact.delta] : []))
      expect(text.join('')).toContain('visible answer')
    },
  )

  it(
    'a stream that fails late after content is not sent again',
    { tags: ['slow'], timeout: CASE_TIMEOUT_MS },
    async () => {
      const { dispatches, requests } = await stalledCall(
        'late-after-content',
        'fails-late-after-content',
      )
      expect(requests).toHaveLength(1)
      expect(dispatches).toHaveLength(1)
      expect(dispatches[0]).toMatchObject({
        firstContent: 'observed',
        terminal: { kind: 'failed', fault: { cause: 'upstream-unavailable' } },
      })
    },
  )

  it(
    'the credential slot of every transport is empty after the stalled send, and no secret was kept',
    { tags: ['slow'], timeout: CASE_TIMEOUT_MS },
    async () => {
      const { local, dispatches } = await stalledCall('stall-slot', 'stops-after-first-event')

      expect(built.slots.length).toBeGreaterThanOrEqual(2)
      for (const slot of built.slots) expect(slot.read()).toBeUndefined()

      expect(JSON.stringify(local.facts)).not.toContain(PLACEHOLDER)
      expect(JSON.stringify(dispatches)).not.toContain(PLACEHOLDER)
    },
  )
})
