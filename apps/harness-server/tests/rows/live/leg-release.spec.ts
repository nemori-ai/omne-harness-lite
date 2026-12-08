// @module-tag slow
// Starts the release tree with the live model open to the tenant and a double of the live upstream at
// the address of direct calls (C303). A member gives an offer; the session selects the loop live with
// that input; the call the loop opens takes the offer, answers the device, and ends when the upstream
// hangs up. Then: a definition that does not allow live, a leg nothing takes, a reference no leg has.
import { identityOperationsKey } from '@omne-harness/identity/cordis'
import { loginStateCodec } from '@omne-harness/legal-identity'
import { LEG_INPUT_TEXT, legHandshake, NO_LIVE_MODEL } from '@omne-harness/live-adapters'
import type { LegChange, LegRef, LegView } from '@omne-harness/live-contract'
import { liveLegsKey, type LiveLegsService } from '@omne-harness/live-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { bodyOf, savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  startLiveUpstream,
  UPSTREAM_ANSWER,
  type LiveUpstreamDouble,
} from '../../support/live-upstream.ts'
import { setModelSwitches } from '../../support/model-switches.ts'
import {
  askerIn,
  extensions,
  files,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-calls.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  textsOf,
  toolCallsByRequest,
  type ReleaseTree,
  type ReleaseTreeOptions,
} from '../../support/release-tree.ts'

const OFFER = 'v=0 offer of the device'
const WAIT_MS = 60_000

/** Waits for a step of the walk; one that has not come by the bound fails on its assertion, not on the timeout of the test. */
async function within<T>(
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
const TIMEOUT = 420_000

async function loginText(tree: ReleaseTree): Promise<string> {
  const operations = tree.scope.get(identityOperationsKey)
  if (operations === undefined) throw new Error('no identity operations')
  const known = await operations.recognizeLogin({ loginProof: savedLoginProof(tree.home) })
  if (known.kind !== 'recognized') throw new Error(`the login: ${known.kind}`)
  const text = loginStateCodec.encode(known.login)
  if (!text.ok) throw new Error('no login text')
  return text.value
}

function legsOf(tree: ReleaseTree): LiveLegsService {
  const legs = tree.scope.get(liveLegsKey) as LiveLegsService | undefined
  if (legs === undefined) throw new Error('the release tree has no liveLegs')
  return legs
}

async function createSession(tree: ReleaseTree, definition: string): Promise<string> {
  const created = await tree.cli(['create-session', '--definition', definition])
  expect(created.status, created.stderr).toBe(0)
  return String(bodyOf(created)['session'])
}

function follow(legs: LiveLegsService, tenant: string, login: string, leg: LegRef): LegChange[] {
  const seen: LegChange[] = []
  const reply = legs.subscribe({ tenant, login, leg }, change => seen.push(change))
  expect(reply.kind).toBe('subscribed')
  return seen
}

const lastView = (seen: readonly LegChange[]): LegView | undefined =>
  seen.filter(change => change.kind === 'changed').at(-1)?.view

async function selectionOf(tree: ReleaseTree, session: string): Promise<unknown> {
  const tenant = tenantOf(savedTenant(tree.home))
  const read = (await tree.clients.session['read-loop-selection']({ tenant, session })) as {
    outcome: string
    body?: { loop: unknown }
  }
  return read.outcome === 'succeeded' ? read.body?.loop : read.outcome
}

async function withUpstream(
  options: Omit<ReleaseTreeOptions, 'modelEndpoints'>,
  body: (tree: ReleaseTree, upstream: LiveUpstreamDouble) => Promise<void>,
): Promise<void> {
  const upstream = await startLiveUpstream()
  try {
    const exitCode = await onReleaseTree(
      {
        ...options,
        modelEndpoints: { openai: upstream.url },
        extraHistoryKinds: ['session.loop-selected', 'intake.routed'],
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

const textOnly = toolCallsByRequest(() => [])

/** A leg the first login of the tree gives in a new session of coding, followed by that login and another. */
async function givenLeg(tree: ReleaseTree) {
  const tenant = savedTenant(tree.home)
  const session = await createSession(tree, 'coding')
  const login = await loginText(tree)
  await tree.relogin()
  const other = await loginText(tree)
  expect(other).not.toEqual(login)
  const legs = legsOf(tree)
  const given = await legs.offer({ tenant, session, login, request: 'r1', offer: OFFER })
  const leg = (given as { view: LegView }).view.leg
  expect(given).toEqual({ kind: 'leg', view: { leg, state: 'ready' } })
  const mine = follow(legs, tenant, login, leg)
  const theirs = follow(legs, tenant, other, leg)
  return { session, leg, mine, theirs }
}

describe('a leg on the release tree (C303)', () => {
  it(
    'is given to the session as one input of the member that selects the loop live in the same commit, and a round opens on it',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream({ script: textOnly, permission: 'bypass-permissions' }, async tree => {
        const { session, leg } = await givenLeg(tree)
        const entries = await within(
          'the round of the leg',
          () => historyOf(tree, session),
          seen => seen.some(entry => entry.kind === 'run.started'),
        )
        const at = (kind: string) => {
          const found = entries.find(entry => entry.kind === kind)
          if (found === undefined) throw new Error(`no ${kind} in the history`)
          return found
        }
        const routed = at('intake.routed').payload as {
          input: string
          source: { name: string }
          said: unknown
        }
        expect([at('session.loop-selected').revision, at('intake.routed').revision]).toEqual([
          at('message.user').revision,
          at('message.user').revision,
        ])
        expect(at('session.loop-selected').payload['declaration']).toMatchObject({
          kind: 'loop',
          name: 'live',
        })
        expect(textsOf(at('message.user').payload)).toEqual(['Started a call'])
        expect([routed.source.name, routed.said]).toEqual(['live.leg', { leg: legHandshake(leg) }])
        expect((at('run.started').payload as { initial: unknown }).initial).toEqual([routed.input])
      })
    },
  )

  it(
    'gives its offer to the call the loop live opens, the answer to its login only, ends with the call, and the loop goes back; the next typed round reads the call input the person never saw',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      const bodies: string[] = []
      const recording: GatewayScript = async request => {
        bodies.push(request.body)
        return textOnly(request)
      }
      await withUpstream(
        { script: recording, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const { session, leg, mine, theirs } = await givenLeg(tree)
          const [made] = await within('the made session', upstream.made, seen => seen.length > 0)
          if (made === undefined) throw new Error('no session was made')
          expect((made.body as { transport: unknown }).transport).toEqual({
            type: 'webrtc',
            sdp: OFFER,
          })
          await within(
            'the leg connected',
            () => lastView(mine),
            view => view?.state === 'connected',
          )
          expect(mine.filter(change => change.kind === 'answer')).toEqual([
            { kind: 'answer', leg, answer: UPSTREAM_ANSWER },
          ])
          expect(theirs.filter(change => change.kind === 'answer')).toEqual([])
          expect(lastView(theirs)).toEqual({ leg, state: 'connected' })
          upstream.hangUp(made.id)
          const ended = await within(
            'the leg ended',
            () => lastView(mine),
            view => view?.state === 'ended',
          )
          expect(ended).toEqual({
            leg,
            state: 'ended',
            reason: { kind: 'call-closed', outcome: 'completed' },
          })
          await within(
            'the loop selected back',
            () => selectionOf(tree, session),
            loop => loop === null,
          )
          const user = (await historyOf(tree, session)).find(entry => entry.kind === 'message.user')
          if (user === undefined) throw new Error('no user message')
          const blocks = (user.payload as { message: { blocks: object[] } }).message.blocks
          expect(blocks).toEqual([
            expect.objectContaining({
              text: LEG_INPUT_TEXT,
              visibility: { toHuman: false, toModel: true },
            }),
          ])
          const before = bodies.length
          const sent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            'what was that',
          ])
          expect(sent.status, sent.stderr).toBe(0)
          const asked = await within(
            'the typed round asks the model',
            () => bodies.slice(before),
            seen => seen.some(body => body.includes('what was that')),
          )
          expect(asked.find(body => body.includes('what was that'))).toContain(LEG_INPUT_TEXT)
        },
      )
    },
  )

  it(
    'ends as not opened with the reason when the Agent definition of the session does not allow live; the loop and the pending inputs stay as they were',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
          const session = await createSession(tree, 'assistant')
          const login = await loginText(tree)
          const given = await legsOf(tree).offer({
            tenant,
            session,
            login,
            request: 'r1',
            offer: OFFER,
          })
          const leg = (given as { view: LegView }).view.leg
          expect(given).toEqual({
            kind: 'leg',
            view: {
              leg,
              state: 'ended',
              reason: { kind: 'not-opened', cause: { by: 'session', reason: 'unfit' } },
            },
          })
          expect(await selectionOf(tree, session)).toBeNull()
          const kinds = (await historyOf(tree, session)).map(entry => entry.kind)
          expect(
            kinds.filter(kind => kind === 'message.user' || kind === 'session.loop-selected'),
          ).toEqual([])
          expect(upstream.made()).toEqual([])
        },
      )
    },
  )

  it(
    'ends as not opened because no live model can be chosen when the tenant has none on, apart from a definition that does not allow live',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      const exitCode = await onReleaseTree({ script: textOnly }, async tree => {
        const tenant = savedTenant(tree.home)
        const session = await createSession(tree, 'coding')
        const login = await loginText(tree)
        const given = await legsOf(tree).offer({
          tenant,
          session,
          login,
          request: 'r1',
          offer: OFFER,
        })
        const leg = (given as { view: LegView }).view.leg
        expect(given).toEqual({
          kind: 'leg',
          view: {
            leg,
            state: 'ended',
            reason: { kind: 'not-opened', cause: { by: 'session', reason: NO_LIVE_MODEL } },
          },
        })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'waits while a run on another loop holds the session for three periods, then the round of the leg takes it and the call opens',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      const held = Promise.withResolvers<void>()
      let asked = 0
      const script: GatewayScript = async request => {
        asked += 1
        if (asked === 1) await held.promise
        return textOnly(request)
      }
      const rowConfig = { live: { expiryMs: 2000 } }
      await withUpstream(
        { script, rowConfig, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
          const session = await tree.startSession('say something')
          await within(
            'the run on the default loop',
            () => asked,
            count => count === 1,
          )
          const login = await loginText(tree)
          const legs = legsOf(tree)
          const given = await legs.offer({ tenant, session, login, request: 'r1', offer: OFFER })
          const leg = (given as { view: LegView }).view.leg
          expect(given).toEqual({ kind: 'leg', view: { leg, state: 'ready' } })
          const mine = follow(legs, tenant, login, leg)
          await new Promise(resolve => setTimeout(resolve, 3 * 2000 + 500))
          expect(lastView(mine)).toEqual({ leg, state: 'ready' })
          expect(upstream.made()).toEqual([])
          held.resolve()
          await within('the made session', upstream.made, seen => seen.length > 0)
          const connected = await within(
            'the leg connected',
            () => lastView(mine),
            view => view?.state !== 'ready' && view?.state !== 'taken',
          )
          expect(connected).toEqual({ leg, state: 'connected' })
        },
      )
    },
  )

  it(
    'refuses a direct call whose reference names no leg of this process as unavailable, and the upstream makes no session',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: plannedFollowing, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
          const session = await createSession(tree, 'coding')
          const made = legHandshake({ tenant, session, leg: 'no-such-leg' })
          const graph = JSON.stringify({
            start: 'take',
            vars: { out: null },
            nodes: {
              take: { kind: 'take', exits: { taken: { to: 'open' } } },
              open: {
                kind: 'live_open',
                model: '"gpt-live-1.1"',
                instructions: '"Answer briefly."',
                media: JSON.stringify(made),
                exits: {
                  opened: { to: 'wait' },
                  failed: { to: 'end', set: { out: '"failed: " + answer.text' } },
                  blocked: { to: 'end', set: { out: '"blocked: " + answer.text' } },
                },
              },
              wait: {
                kind: 'take',
                wait: ['session.live-call'],
                exits: {
                  taken: { to: 'end', set: { out: 'json(answer.inputs)' } },
                  unreachable: { to: 'end', set: { out: '"unreachable"' } },
                },
              },
              end: {
                kind: 'finish',
                reply: 'out',
                exits: { vetoed: { to: 'end', back: 'budget' } },
              },
            },
          })
          const loop = `---\nname: calling\nsummary: Opens a direct call.\n---\n`
          const write = (path: string, text: string): PlannedCall =>
            files('write', { path, text, mode: 'create', parents: true })
          const use: PlannedCall = {
            tool: 'Tools',
            command: 'execute',
            params: { name: 'Loops', command: 'use', arguments: { name: 'calling' } },
          }
          const answered = await askerIn(tree)(
            session,
            [write('loops/calling/LOOP.md', loop)],
            [write('loops/calling/loop.json', graph)],
            [
              extensions('publish', {
                id: 'op-loop-calling',
                category: 'LoopDefinition',
                name: 'calling',
                dir: 'loops/calling',
              }),
            ],
            [use],
          )
          expect(answered).toContain('done OmneExtensions publish')
          const sent = await tree.cli(['send-input', '--session', session, '--text', 'call'])
          expect(sent.status, sent.stderr).toBe(0)
          const entries = await within(
            'the run of the loop to end',
            () => historyOf(tree, session),
            seen => seen.filter(entry => entry.kind === 'run.terminal').length >= 2,
            120_000,
          )
          const reply = entries.filter(entry => entry.kind === 'message.assistant').at(-1)
          const [heard] = JSON.parse(textsOf(reply?.payload).join('')) as [
            { source: string; live: { ended: unknown } },
          ]
          expect([heard.source, heard.live.ended]).toEqual([
            'session.live-call',
            {
              kind: 'failed',
              fault: {
                cause: 'upstream-unavailable',
                diagnostic: 'live-handshake-unavailable',
                upstreamStatus: null,
              },
            },
          ])
          expect(upstream.made()).toEqual([])
        },
      )
    },
  )
})
