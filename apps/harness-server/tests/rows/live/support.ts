import type { Context, Fiber } from '@deepseek-ai/cordis'
import { identityOperationsKey } from '@omne-harness/identity/cordis'
import { loginStateCodec, tenantCodec } from '@omne-harness/legal-identity'
import { frontOf } from '@omne-harness/live-adapters'
import type {
  IntakeContent,
  IntakeSource,
  LegChange,
  LegRef,
  LegView,
} from '@omne-harness/live-contract'
import {
  liveLegsKey,
  putIntakeSource,
  type LiveLegsService,
} from '@omne-harness/live-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { expect } from 'vitest'
import { savedLoginProof, savedTenant, bodyOf } from '../../r9/support.ts'
import { startLiveUpstream, type LiveUpstreamDouble } from '../../support/live-upstream.ts'
import { setModelSwitches } from '../../support/model-switches.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  toolCallsByRequest,
  type ReleaseTree,
  type ReleaseTreeOptions,
} from '../../support/release-tree.ts'

export const OFFER = 'v=0 offer of the device'
export const WAIT_MS = 60_000
export const TIMEOUT = 420_000
export const textOnly = toolCallsByRequest(() => [])

/** Waits for a step of the walk; one that has not come by the bound fails on its assertion, not on the timeout of the test. */
export async function within<T>(
  what: string,
  read: () => T | Promise<T>,
  done: (value: T) => boolean,
  ms = WAIT_MS,
): Promise<T> {
  const until = performance.now() + ms
  for (;;) {
    const value = await read()
    if (done(value)) return value
    expect(
      performance.now() < until,
      `${what} within ${String(ms)} ms: ${JSON.stringify(value)}`,
    ).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 200))
  }
}

export async function loginText(tree: ReleaseTree): Promise<string> {
  const operations = tree.scope.get(identityOperationsKey)
  if (operations === undefined) throw new Error('no identity operations')
  const known = await operations.recognizeLogin({ loginProof: savedLoginProof(tree.home) })
  if (known.kind !== 'recognized') throw new Error(`the login: ${known.kind}`)
  const text = loginStateCodec.encode(known.login)
  if (!text.ok) throw new Error('no login text')
  return text.value
}

export function legsOf(tree: ReleaseTree): LiveLegsService {
  const legs = tree.scope.get(liveLegsKey) as LiveLegsService | undefined
  if (legs === undefined) throw new Error('the release tree has no liveLegs')
  return legs
}

export async function createSession(tree: ReleaseTree, definition: string): Promise<string> {
  const created = await tree.cli([
    'create-session',
    '--definition',
    definition,
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])
  expect(created.status, created.stderr).toBe(0)
  return String(bodyOf(created)['session'])
}

export function follow(
  legs: LiveLegsService,
  tenant: string,
  login: string,
  leg: LegRef,
): LegChange[] {
  const seen: LegChange[] = []
  const reply = legs.subscribe({ tenant, login, leg }, change => seen.push(change))
  expect(reply.kind).toBe('subscribed')
  return seen
}

/** The front of the call a leg was offered for: the child of its session the call runs in. */
export const frontSession = (tree: ReleaseTree, { leg }: LegRef): string => {
  const tenant = tenantCodec.parse(savedTenant(tree.home))
  if (!tenant.ok) throw new Error('no tenant')
  return frontOf(tenant.value, leg).session
}

export const lastView = (seen: readonly LegChange[]): LegView | undefined =>
  seen.filter(change => change.kind === 'changed').at(-1)?.view

export async function selectionOf(tree: ReleaseTree, session: string): Promise<unknown> {
  const tenant = tenantOf(savedTenant(tree.home))
  const read = (await tree.clients.session['read-loop-selection']({ tenant, session })) as {
    outcome: string
    body?: { loop: unknown }
  }
  return read.outcome === 'succeeded' ? read.body?.loop : read.outcome
}

export async function childrenOf(tree: ReleaseTree, session: string): Promise<string[]> {
  const listed = await tree.clients.session['list-sessions']({
    tenant: tenantOf(savedTenant(tree.home)),
    cursor: null,
    parent: sessionRef(session),
  })
  return listed.outcome === 'succeeded'
    ? listed.body.sessions.map(item => String(item.session))
    : []
}

export async function withUpstream(
  options: Omit<ReleaseTreeOptions, 'modelEndpoints'>,
  body: (tree: ReleaseTree, upstream: LiveUpstreamDouble) => Promise<void>,
): Promise<void> {
  const upstream = await startLiveUpstream()
  try {
    const exitCode = await onReleaseTree(
      {
        ...options,
        modelEndpoints: { openai: upstream.url },
        extraHistoryKinds: [
          'session.loop-selected',
          'intake.routed',
          'message.system_reminder',
          ...(options.extraHistoryKinds ?? []),
        ],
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

export const TICKER = 'test.ticker'

/**
 * The input source the tests carry: once started, an entry every `everyMs` with the text `tick <n>` and one original,
 * the originals taken in turn. It keeps `carry` entries; after `wakeNext()` its next entry wakes the session spawned.
 */
export function ticker(contents: readonly IntakeContent[], everyMs = 2500, carry?: number) {
  const counts = { started: 0, stopped: 0, emitted: 0 }
  let wake = false
  const source: IntakeSource = {
    name: TICKER,
    label: 'Ticker',
    enabled: false,
    ...(carry === undefined ? {} : { carry }),
    async start(host) {
      counts.started += 1
      const timer = setInterval(() => {
        counts.emitted += 1
        const content = contents[counts.emitted % contents.length]
        if (content === undefined) return
        host.emit({
          text: `tick ${String(counts.emitted)}`,
          contents: [content],
          ...(wake ? { wake: true } : {}),
        })
        wake = false
      }, everyMs)
      return () => {
        counts.stopped += 1
        clearInterval(timer)
      }
    },
  }
  return { source, counts, wakeNext: () => void (wake = true) }
}

/** Puts a source on `live.intake-sources` of the tree for the whole deployment; disposing the fiber takes it away. */
export async function putSource(tree: ReleaseTree, source: IntakeSource): Promise<Fiber> {
  const fiber = tree.scope.plugin({
    name: `intake-${source.name}`,
    inject: [dynamisKey],
    apply(ctx: Context) {
      putIntakeSource(ctx, source)
    },
  })
  await fiber
  return fiber
}
