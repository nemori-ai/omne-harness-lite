// @module-tag slow
// Starts the release tree with the live model open to the tenant and a double of the live upstream. A person talks in
// text, calls, chats, asks for work, hangs up and types on. The session is the same one all along: the call runs in a
// child of it, the front, and nothing of the call opens, stops or changes a round of the session but the work asked for.
import type { LegView } from '@omne-harness/live-contract'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  textsOf,
  toolCallsByRequest,
  unsettledExecutions,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  childrenOf,
  createSession,
  follow,
  lastView,
  legsOf,
  loginText,
  OFFER,
  selectionOf,
  TIMEOUT,
  withUpstream,
  within,
} from './support.ts'

type Entries = Awaited<ReturnType<typeof historyOf>>
type Routed = Readonly<{
  source: { name: string }
  said?: Record<string, unknown>
  frame?: { kind: string; text?: string }
}>
const routedIn = (entries: Entries, source: string) =>
  entries
    .filter(entry => entry.kind === 'intake.routed')
    .map(entry => entry.payload as unknown as Routed)
    .filter(routed => routed.source.name === source)
const endsIn = (entries: Entries) =>
  entries
    .filter(entry => entry.kind === 'run.terminal')
    .map(entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome)

const send = async (tree: ReleaseTree, session: string, text: string) => {
  const sent = await tree.cli(['send-input', '--session', session, '--text', text])
  expect(sent.status, sent.stderr).toBe(0)
}
const rounds = (tree: ReleaseTree, session: string, count: number) =>
  within(
    `round ${String(count)} of the session`,
    () => historyOf(tree, session),
    entries => endsIn(entries).length >= count,
  )

/** The member calls the session; what the device sees of the leg, and the upstream's session once the call is open. */
async function called(tree: ReleaseTree, session: string, made: () => readonly { id: string }[]) {
  const tenant = savedTenant(tree.home)
  const login = await loginText(tree)
  const legs = legsOf(tree)
  const already = made().length
  const request = `r${String(already + 1)}`
  const given = await legs.offer({ tenant, session, login, request, offer: OFFER })
  const { leg } = (given as { view: LegView }).view
  const seen = follow(legs, tenant, login, leg)
  await within(
    'the call open',
    () => lastView(seen),
    view => view?.state === 'connected',
  )
  await within(
    'the start of the call in the log of the session',
    async () => routedIn(await historyOf(tree, session), 'live.heard'),
    all => all.filter(({ frame }) => frame?.kind === 'started').length > already,
  )
  return { seen, upstreamId: made()[already]!.id }
}

describe('a call with a session on the release tree', () => {
  it.each(['general-purpose', 'coding'])(
    'of %s: the session goes on as it is; chat reaches its log and opens no round, an errand opens one whose answer is spoken, and after the call the first typed words are answered',
    { tags: ['slow'], timeout: TIMEOUT },
    async agent => {
      const requests: Asked[] = []
      const plain = toolCallsByRequest(() => [])
      const script: GatewayScript = async request => {
        requests.push(request.asked)
        return plain(request)
      }
      const options = {
        script,
        permission: 'bypass-permissions',
        unacknowledgedResults: 4,
      } as const
      await withUpstream(options, async (tree, upstream) => {
        const session = await createSession(tree, agent)
        await send(tree, session, 'Plan a trip to Bergen')
        await rounds(tree, session, 1)
        const { seen, upstreamId } = await called(tree, session, upstream.made)

        // The call opens on the conversation of the session.
        const { instructions, input } = (
          upstream.made()[0]!.body as {
            session: {
              instructions: string
              input: { role: string; content: { text: string }[] }[]
            }
          }
        ).session
        expect(instructions).toContain('Backend worker tools bound on this session:')
        const told = input.map(({ role, content }) => [role, content[0]?.text])
        expect(told).toContainEqual(['user', 'Plan a trip to Bergen'])
        expect(told).toContainEqual(['assistant', 'done'])
        const [front] = await childrenOf(tree, session)
        expect(front).toBeDefined()
        expect(await selectionOf(tree, session)).toBeNull()

        // Chat: in the log at once, in order; no model is asked and no round opens.
        const asked = requests.length
        await upstream.speak(upstreamId, 'caller', [
          { text: 'It is lovely weather today.', startMs: 0, endMs: 900, probability: 0 },
        ])
        await upstream.speak(upstreamId, 'model', [
          { text: 'It is, isn’t it?', startMs: 1000, endMs: 1500, probability: 0 },
        ])
        const chat = await within(
          'the chat in the log of the session',
          async () =>
            routedIn(await historyOf(tree, session), 'live.heard').map(each => each.frame),
          frames => frames.filter(frame => frame?.kind === 'transcript').length === 2,
        )
        expect(chat.map(frame => [frame?.kind, frame?.text])).toEqual([
          ['started', undefined],
          ['transcript', 'It is lovely weather today.'],
          ['transcript', 'It is, isn’t it?'],
        ])
        expect([requests.length, endsIn(await historyOf(tree, session))]).toEqual([
          asked,
          ['completed'],
        ])

        // An errand: one round, which reads what was said before it; its answer is spoken for that errand.
        await upstream.speak(upstreamId, 'caller', [
          { text: 'Find a train to Bergen.', startMs: 2000, endMs: 2900, probability: 0 },
        ])
        upstream.say(upstreamId, {
          type: 'session.delegation.created',
          offset_ms: 2950,
          delegation: { id: 'd1' },
        })
        await rounds(tree, session, 2)
        const work = requests.at(-1)!
        for (const words of ['It is lovely weather today.', 'Find a train to Bergen.', 'errand d1'])
          expect(work.transcript).toContain(words)
        expect(work.transcript).toContain('live.call')
        const spoken = await within(
          'the answer spoken',
          () =>
            upstream
              .made()[0]!
              .heard.filter(message => message['type'] === 'session.commentary.append'),
          heard => heard.length > 0,
        )
        expect(spoken.map(each => [each['delegation_id'], each['content']])).toEqual([
          ['d1', 'done'],
        ])

        // The end: the front is over and put away, the session was asked for nothing more.
        await upstream.hangUp(upstreamId)
        await within(
          'the leg ended',
          () => lastView(seen),
          view => view?.state === 'ended',
        )
        await within(
          'the front put away',
          () => childrenOf(tree, session),
          children => children.length === 0,
        )
        const after = await historyOf(tree, session)
        expect(endsIn(after)).toEqual(['completed', 'completed'])
        expect(routedIn(after, 'live.heard').at(-1)?.frame?.kind).toBe('ended')
        expect(await selectionOf(tree, session)).toBeNull()

        await send(tree, session, 'And the hotel?')
        expect(endsIn(await rounds(tree, session, 3))).toEqual(Array(3).fill('completed'))
        expect(requests.at(-1)!.transcript).toContain('And the hotel?')
        expect(textsOf(after.at(-1)?.payload)).toBeDefined()
      })
    },
  )

  it(
    'ends when the person leaves though the upstream notices nothing, and when its session is put away; what the person typed or stopped meanwhile is told to the call',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      const held = Promise.withResolvers<void>()
      const plain = toolCallsByRequest(() => [])
      const script: GatewayScript = async request => {
        if (request.asked.mentions('Take your time')) await held.promise
        return plain(request)
      }
      const options = {
        script,
        permission: 'bypass-permissions',
        unacknowledgedResults: 8,
      } as const
      await withUpstream(options, async (tree, upstream) => {
        const session = await createSession(tree, 'general-purpose')
        const { seen, upstreamId } = await called(tree, session, upstream.made)
        const heard = (type: string) =>
          upstream.made()[0]!.heard.filter(message => message['type'] === type)
        upstream.say(upstreamId, {
          type: 'session.delegation.created',
          offset_ms: 10,
          delegation: { id: 'd1' },
        })
        await rounds(tree, session, 1)
        await send(tree, session, 'Take your time')
        const typed = await within(
          'what was typed told to the call',
          () => heard('session.thinking.append').map(each => String(each['content'])),
          told => told.some(text => text.includes('Take your time')),
        )
        expect(typed.join()).toContain('The person typed in the session: Take your time')
        const started = await within(
          'the round of the typed words',
          () => historyOf(tree, session),
          entries => entries.filter(entry => entry.kind === 'run.started').length === 2,
        )
        const { run } = started.filter(entry => entry.kind === 'run.started').at(-1)!.payload as {
          run: string
        }
        const stopped = await tree.clients.session['cancel-run']({
          tenant: tenantOf(savedTenant(tree.home)),
          session: sessionRef(session),
          controlId: 'stop',
          run,
          urgency: 'graceful',
        } as never)
        expect(stopped.outcome).toBe('succeeded')
        await within(
          'the stop told to the call',
          () => heard('session.thinking.append').map(each => String(each['content'])),
          told => told.some(text => text.includes('stopped before it answered')),
        )
        held.resolve()
        expect(lastView(seen)?.state).toBe('connected')

        const { leg } = lastView(seen)!
        await legsOf(tree).leave({ tenant: leg.tenant, leg })
        await within(
          'the upstream told to close',
          () => heard('session.close'),
          all => all.length === 1,
        )
        const gone = () => childrenOf(tree, session)
        await within('the front put away', gone, children => children.length === 0)
        const log = await historyOf(tree, session)
        expect(routedIn(log, 'live.heard').at(-1)?.frame?.kind).toBe('ended')

        const again = await called(tree, session, upstream.made)
        await tree.archive(session)
        const ended = await within(
          'the leg of the archived session ended',
          () => lastView(again.seen),
          view => view?.state === 'ended',
        )
        expect(ended).toMatchObject({ reason: { kind: 'call-closed' } })
        // A server that stops while the front still waits for the end of its call says, as it is, that it did not finish.
        await within(
          'the front done with its call',
          () => unsettledExecutions(tree.storageRoot),
          open => open === 0,
        )
      })
    },
  )
})
