// @module-tag slow
// Starts the release tree with the live model open to the tenant and a double of the live upstream at
// the address of direct calls (C303). A member gives an offer; the front of the call takes it, answers the
// device, and ends when the upstream hangs up; a session at work is called all the same. Then: a definition that
// does not allow live, a session that takes nothing, no live model, a reference no leg has.
import { testAgents } from '../../support/test-agents.ts'
import { legHandshake, NO_LIVE_MODEL } from '@omne-harness/live-adapters'
import type { LegView } from '@omne-harness/live-contract'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { UPSTREAM_ANSWER } from '../../support/live-upstream.ts'
import {
  planner,
  extensions,
  files,
  plannedFollowing,
  loops,
  type PlannedCall,
} from '../../support/planned-model.ts'
import { historyOf, onReleaseTree, textsOf, type ReleaseTree } from '../../support/release-tree.ts'
import {
  createSession,
  follow,
  lastView,
  legsOf,
  loginText,
  OFFER,
  textOnly,
  TIMEOUT,
  withUpstream,
  within,
} from './support.ts'

/** A leg the first login of the tree gives in a new session, followed by that login and another. */
async function givenLeg(tree: ReleaseTree) {
  const tenant = savedTenant(tree.home)
  const session = await createSession(tree, 'general-purpose')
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
  return { leg, mine, theirs }
}

describe('a leg on the release tree (C303)', () => {
  it(
    'gives its offer to the call its front opens, the answer to its login only, and ends with the call',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const { leg, mine, theirs } = await givenLeg(tree)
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
          await upstream.hangUp(made.id)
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
        },
      )
    },
  )

  it(
    'opens for a definition that gives no tools; ends as not opened, with the reason, for one that does not allow live and for a session put away',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      const defaultModel = { name: 'anthropic/claude-sonnet-5.6' }
      const agents = {
        toolless: { defaultModel },
        quiet: { defaultModel, allowedLoops: ['default'] },
      }
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions', addedRows: [testAgents(agents)] },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
          const login = await loginText(tree)
          const offered = async (session: string) => {
            const asked = { tenant, session, login, request: 'r1', offer: OFFER }
            const given = await legsOf(tree).offer(asked)
            return (given as { view: LegView }).view
          }
          const quiet = await createSession(tree, 'quiet')
          const { leg, ...refused } = await offered(quiet)
          expect(leg.session).toBe(quiet)
          const by = 'session'
          expect(refused).toEqual({
            state: 'ended',
            reason: { kind: 'not-opened', cause: { by, reason: 'not-allowed' } },
          })
          expect((await historyOf(tree, quiet)).map(entry => entry.kind)).not.toContain(
            'intake.routed',
          )
          const away = await createSession(tree, 'toolless')
          await tree.archive(away)
          expect(await offered(away)).toMatchObject({
            reason: { kind: 'not-opened', cause: { by, reason: 'archived' } },
          })
          expect(upstream.made()).toEqual([])

          const open = await offered(await createSession(tree, 'toolless'))
          const seen = follow(legsOf(tree), tenant, login, open.leg)
          await within(
            'the call open',
            () => lastView(seen),
            view => view?.state === 'connected',
          )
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
        const session = await createSession(tree, 'general-purpose')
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
    'opens while the session is at work, whose round goes on; what is said meanwhile is there and does not keep the round from ending',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      const held = Promise.withResolvers<void>()
      let asked = 0
      const script: GatewayScript = async request => {
        asked += 1
        if (asked === 1) await held.promise
        return textOnly(request)
      }
      const options = {
        script,
        permission: 'bypass-permissions',
        unacknowledgedResults: 4,
      } as const
      await withUpstream(options, async (tree, upstream) => {
        const tenant = savedTenant(tree.home)
        const session = await tree.startSession('say something')
        await within(
          'the round of the session',
          () => asked,
          count => count === 1,
        )
        const login = await loginText(tree)
        const legs = legsOf(tree)
        const given = await legs.offer({ tenant, session, login, request: 'r1', offer: OFFER })
        const { leg } = (given as { view: LegView }).view
        const mine = follow(legs, tenant, login, leg)
        await within(
          'the call open',
          () => lastView(mine),
          view => view?.state === 'connected',
        )
        await upstream.speak(upstream.made()[0]!.id, 'caller', [
          { text: 'No rush.', startMs: 0, endMs: 500, probability: 0 },
        ])
        const heard = (entries: Awaited<ReturnType<typeof historyOf>>) =>
          JSON.stringify(entries).includes('No rush.')
        const during = await within('the words', () => historyOf(tree, session), heard)
        expect(during.some(entry => entry.kind === 'run.terminal')).toBe(false)
        held.resolve()
        const after = await within(
          'the round to end',
          () => historyOf(tree, session),
          entries => entries.some(entry => entry.kind === 'run.terminal'),
        )
        expect([asked, after.filter(entry => entry.kind === 'run.started').length]).toEqual([1, 1])
      })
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
          const session = await createSession(tree, 'general-purpose')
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
          const use = loops('use', { name: 'calling' })
          const answered = await planner(tree)(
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
                unsent: true,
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
