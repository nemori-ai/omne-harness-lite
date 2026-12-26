// @module-tag slow
// Starts the release tree with the live model open to the tenant and a double of the live upstream, and walks
// live/v1 over the new address: an offer, the same request asked after, the leg watched by the login that gave
// it and by another, the call answered and hung up, a leg left, and one the server does not have.
import { liveProtocol } from '@omne-harness/live-protocol'
import { createClient, type ClientOf } from '@omne-harness/sdk/core'
import { describe, expect, it } from 'vitest'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  startLiveUpstream,
  UPSTREAM_ANSWER,
  type LiveUpstreamDouble,
} from '../../support/live-upstream.ts'
import { setModelSwitches } from '../../support/model-switches.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest, type ReleaseTree } from '../../support/release-tree.ts'
import { bodyOf } from '../../r9/support.ts'

type Live = ClientOf<typeof liveProtocol>
const OFFER = 'v=0 offer of the device'
const TIMEOUT = 300_000

async function within<T>(what: string, read: () => T, done: (value: T) => boolean, ms = 60_000) {
  const until = performance.now() + ms
  for (;;) {
    const value = read()
    if (done(value)) return value
    expect(
      performance.now() < until,
      `${what} within ${String(ms)} ms: ${JSON.stringify(value)}`,
    ).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 200))
  }
}

/** Reads every frame of one watch into a list, until it ends; the end goes last as `{ end }`. */
function watch(live: Live, open: Parameters<Live['observe']['leg']>[0]) {
  const seen: unknown[] = []
  const controller = new AbortController()
  void (async () => {
    const frames = live.observe.leg(open, { signal: controller.signal })
    for (;;) {
      const next = await frames.next()
      if (next.done === true) {
        seen.push({ end: next.value })
        return
      }
      seen.push(next.value)
    }
  })()
  return { seen, stop: () => controller.abort() }
}

async function onTree(body: (tree: ReleaseTree, upstream: LiveUpstreamDouble) => Promise<void>) {
  const upstream = await startLiveUpstream()
  try {
    const exitCode = await onReleaseTree(
      {
        script: toolCallsByRequest(() => []),
        permission: 'bypass-permissions',
        modelEndpoints: { openai: upstream.url },
      },
      async tree => {
        await setModelSwitches(tree, { 'gpt-live-1.1': true }, 'live', 'openai')
        await body(tree, upstream)
      },
    )
    expect(exitCode).toBe(0)
  } finally {
    await upstream.close()
  }
}

describe('live/v1 on the release tree', () => {
  it(
    'gives an offer, answers the login that gave it only, ends with the call; leaves; refuses a leg it does not have',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await onTree(async (tree, upstream) => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(created.status, created.stderr).toBe(0)
        const session = String(bodyOf(created)['session'])
        const tenant = tenantOf(savedTenant(tree.home))
        const first = savedLoginProof(tree.home)
        const mine: Live = createClient(
          liveProtocol,
          protocolTransport(originOf(tree.port), savedCredentials(tree.home, { proof: first })),
        )
        const given = await mine.offer({ tenant, session, request: 'press-1', offer: OFFER })
        if (given.outcome !== 'succeeded') throw new Error(JSON.stringify(given))
        const { leg } = given.body
        expect(given.body).toEqual({ leg, state: 'ready' })
        const again = await mine.recognize({ tenant, session, request: 'press-1' })
        expect(again).toMatchObject({ outcome: 'succeeded', body: { leg } })
        const proof = await tree.relogin()
        const theirs: Live = createClient(
          liveProtocol,
          protocolTransport(originOf(tree.port), savedCredentials(tree.home, { proof })),
        )
        const watching = watch(mine, { tenant, session, leg })
        const other = watch(theirs, { tenant, session, leg })
        const [made] = await within('the made session', upstream.made, seen => seen.length > 0)
        if (made === undefined) throw new Error('no session was made')
        await within(
          'the answer',
          () => watching.seen,
          seen => seen.some(frame => (frame as { kind?: string }).kind === 'answer'),
        )
        await upstream.hangUp(made.id)
        const ended = { leg, state: 'ended', reason: { kind: 'call-closed', outcome: 'completed' } }
        await within(
          'the end of mine',
          () => watching.seen,
          seen => seen.at(-1) !== undefined && 'end' in (seen.at(-1) as object),
        )
        await within(
          'the end of theirs',
          () => other.seen,
          seen => seen.at(-1) !== undefined && 'end' in (seen.at(-1) as object),
        )
        expect(
          watching.seen.filter(frame => (frame as { kind?: string }).kind === 'answer'),
        ).toEqual([{ kind: 'answer', answer: UPSTREAM_ANSWER }])
        expect(other.seen.filter(frame => (frame as { kind?: string }).kind === 'answer')).toEqual(
          [],
        )
        expect(watching.seen.slice(-2)).toEqual([
          { kind: 'changed', view: ended },
          { end: { kind: 'ended', reason: 'ended' } },
        ])
        expect(other.seen.slice(-2)).toEqual(watching.seen.slice(-2))

        const next = await mine.offer({ tenant, session, request: 'press-2', offer: OFFER })
        if (next.outcome !== 'succeeded') throw new Error(JSON.stringify(next))
        const left = await mine.leave({ tenant, session, leg: next.body.leg })
        expect(left).toEqual({
          outcome: 'succeeded',
          body: { leg: next.body.leg, state: 'ended', reason: { kind: 'left' } },
        })
        expect(await mine.leave({ tenant, session, leg: 'no-such-leg' })).toEqual({
          outcome: 'not-found',
          body: {},
        })
        const none = watch(mine, { tenant, session, leg: 'no-such-leg' })
        await within(
          'the refusal',
          () => none.seen,
          seen => seen.length > 0,
        )
        expect(none.seen).toEqual([{ end: { kind: 'refused', outcome: 'invalid' } }])
      })
    },
  )
})
