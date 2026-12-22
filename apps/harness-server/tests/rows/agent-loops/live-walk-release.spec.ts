// @module-tag slow
// Starts the release tree with a live model answered by a stand-in upstream on the gateway: a session talks in text,
// the member calls, the official loop live opens the call on the conversation and spawns the session that does the
// work, passes an errand to it and says its answer into the call; the call ends and the text goes on (C206).
import { describe, expect, it } from 'vitest'
import { LIVE_LOOP } from '@omne-harness/agent'
import { inputSourceName, type SessionId } from '@omne-harness/session-contract'
import { operationId, ordinaryInput } from '@omne-harness/session-contract/testing'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import type { LiveLink, LiveMessage } from '../../../src/lab/model-gateway/live-socket.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { setModelSwitches } from '../../support/model-switches.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { call, registryAs } from '../dispatch/release-support.ts'

const LIVE_MODEL = 'gpt-live-1.1'
const node = (name: string) =>
  (LIVE_LOOP.definition.graph as { nodes: Record<string, Record<string, string>> }).nodes[name]!
// The two instructions of the loop as it ships: the front's own part, and what it tells the session it spawns.
const FRONT = JSON.parse(
  node('before_open')['object']!.match(/'instructions': (".*")\}$/su)![1]!,
) as string
const BACK = JSON.parse(node('spawn_plain')['instruction']!) as string
const ANSWER = 'The train leaves at nine.'

type Chat = Readonly<{ messages: readonly Readonly<{ role: string; content: unknown }>[] }>
const textOf = (content: unknown) =>
  typeof content === 'string' ? content : textsOf(content).join('') || JSON.stringify(content)

/** The live upstream as the test holds it: each session opened, what it heard, and whether it opens at all. */
function liveUpstream(opens = true) {
  const links: LiveLink[] = []
  const live = (link: LiveLink) => {
    if (!opens) return 'refuse' as const
    links.push(link)
    link.listen(message => {
      const type = String(message['type'])
      if (type === 'session.start') link.send({ type: 'session.started', session: {} })
      if (type.endsWith('.append'))
        link.send({ type: `${type}ed`, client_event_id: message['event_id'] })
    })
    return 'open' as const
  }
  return { links, live }
}

/** The chat upstream: the anchor's runs answer text; the spawned session answers the errand with a speak. */
function chatUpstream(anchor: { id: string }) {
  const anchorBodies: Chat[] = []
  const backBodies: Chat[] = []
  const plain = toolCallsByRequest(() => [])
  const back = toolCallsByRequest(body => {
    const at = body.lastIndexOf('find a train')
    return at >= 0 && !body.slice(at).includes('"role":"tool"')
      ? [call('c_speak', 'message', { to: anchor.id, text: `speak d1\n${ANSWER}` })]
      : []
  })
  return {
    anchorBodies,
    backBodies,
    script: async (request: Parameters<typeof plain>[0]) => {
      const spawned = request.body.includes(BACK.slice(0, 60))
      ;(spawned ? backBodies : anchorBodies).push(JSON.parse(request.body) as Chat)
      return (spawned ? back : plain)(request)
    },
  }
}

const runs = (tree: ReleaseTree, session: string, count: number) =>
  pollUntil(
    `run ${String(count)} of ${session} to end`,
    () => historyOf(tree, session),
    entries => entries.filter(entry => entry.kind === 'run.terminal').length >= count,
  )

/** A session of coding that has had one text run, on a tree whose tenant has the live model on and Live's leg source (the row live registers it). */
async function talked(tree: ReleaseTree, anchor: { id: string }) {
  await setModelSwitches(tree, { [LIVE_MODEL]: true }, 'live', 'openai')
  const created = await tree.cli(['create-session', '--definition', 'coding'])
  expect(created.status, created.stderr).toBe(0)
  const session = String(
    (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
  ) as SessionId
  anchor.id = session
  const sent = await tree.cli([
    'send-input',
    '--session',
    session,
    '--text',
    'Plan a trip to Bergen',
  ])
  expect(sent.status, sent.stderr).toBe(0)
  await runs(tree, session, 1)
  return session
}

/** The member calls: the leg comes in by its source with the reselection of the loop live, in one commit. */
async function call_(tree: ReleaseTree, session: SessionId, name: string) {
  const login = await loginAccess(tree)
  const typed = (await historyOf(tree, session)).find(entry => entry.kind === 'message.user')
  const origin = (typed!.payload as { source: unknown }).source
  const intake = tree.scope
    .intercept(sessionKey, { caller: 'intake' })
    .get(sessionKey, false) as SessionService
  const accepted = await intake.work.accept({
    ...login,
    session,
    operation: operationId(`accept-${name}`),
    value: {
      ...ordinaryInput(name, 'Call'),
      origin,
      source: inputSourceName('live.leg'),
      said: {},
    },
    reselect: {
      loop: 'live',
      authorization: { owner: 'test', record: name, revision: '1', digest: `test:${name}` },
    },
  } as never)
  expect(accepted, JSON.stringify(accepted)).toHaveProperty('ok')
}

const loopOf = async (tree: ReleaseTree, session: string) => {
  const read = await tree.clients.session['read-loop-selection']({
    tenant: tenantOf(savedTenant(tree.home)),
    session: sessionRef(session),
  })
  return read.outcome === 'succeeded' ? read.body.loop : read.outcome
}
const modelOf = async (tree: ReleaseTree, session: string) => {
  const read = await tree.clients.session['read-model-selection']({
    tenant: tenantOf(savedTenant(tree.home)),
    session: sessionRef(session),
  })
  return read.outcome === 'succeeded' ? [read.body.model, read.body.reasoningEffort] : read.outcome
}
const childrenOf = async (tree: ReleaseTree, session: string) => {
  const listed = await tree.clients.session['list-sessions']({
    tenant: tenantOf(savedTenant(tree.home)),
    cursor: null,
    parent: sessionRef(session),
  })
  return listed.outcome === 'succeeded'
    ? listed.body.sessions.map(item => [String(item.session), item.definition])
    : []
}
const reminders = (entries: Awaited<ReturnType<typeof historyOf>>, words: string) =>
  entries
    .filter(entry => entry.kind === 'message.system_reminder')
    .map(entry => textsOf(entry.payload).join('\n'))
    .filter(text => text.includes(words))
const outcomesOf = (entries: Awaited<ReturnType<typeof historyOf>>) =>
  entries
    .filter(entry => entry.kind === 'run.terminal')
    .map(entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome)
const withoutIds = (messages: readonly LiveMessage[]) =>
  messages.map(({ event_id: _id, ...rest }) => rest)

describe('a call on the release tree, through the official loop live (C206)', () => {
  it(
    'talks, calls, hands an errand to the session it spawned, says its answer, hangs up and talks on with the call in view',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const anchor = { id: '' }
      const upstream = liveUpstream()
      const chat = chatUpstream(anchor)
      const options = {
        script: chat.script,
        live: upstream.live,
        permission: 'bypass-permissions',
        // The open call holds one Model result until it ends; the spawned session's calls need more than one.
        unacknowledgedResults: 4,
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        // 1. A text run.
        const session = await talked(tree, anchor)
        const before = { loop: await loopOf(tree, session), model: await modelOf(tree, session) }
        const system = chat.anchorBodies[0]?.messages.find(message => message.role === 'system')

        // 2. The leg with the reselection: the loop is live, and the run that takes it is the live loop's.
        await call_(tree, session, 'leg-1')
        expect(await loopOf(tree, session)).toEqual('live')
        await pollUntil(
          'the call to open',
          () => upstream.links.length,
          count => count === 1,
        )
        const link = upstream.links[0]!

        // 3. The opening: the definition's instructions, the dynamically projected bound worker tools, then the loop's own; the text run in its history.
        const start = link.heard[0] as {
          type: string
          session: { instructions: string; input: unknown }
        }
        expect(start.type).toEqual('session.start')
        expect(start.session.instructions.startsWith('# Role and goal\n')).toBe(true)
        expect(start.session.instructions).toContain('# Instructions and trust\n')
        expect(start.session.instructions).toContain('# Safety and workspace boundary\n')
        expect(start.session.instructions).not.toContain('# Working method\n')
        expect(start.session.instructions).not.toContain('# Tools\n')
        expect(start.session.instructions).toContain(
          '\n\nBackend worker tools bound on this session:\n',
        )
        expect(start.session.instructions).toContain('- Files (')
        expect(start.session.instructions).toContain('- Shell (')
        expect(start.session.instructions.endsWith(`\n\n${FRONT}`)).toBe(true)
        // The runtime context the session's view begins with goes first, as the developer's words.
        const [context, ...said] = start.session.input as readonly Readonly<{ role: string }>[]
        expect(context?.role).toEqual('developer')
        expect(said).toEqual([
          {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: 'Plan a trip to Bergen' }],
          },
          { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] },
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Call' }] },
        ])

        // 4. One session spawned: a fork, on the definition, loop, model and effort before the call.
        const children = await pollUntil(
          'the spawned session',
          () => childrenOf(tree, session),
          listed => listed.length === 1,
        )
        const child = String(children[0]?.[0])
        expect(children).toEqual([[child, 'coding']])
        expect({ loop: await loopOf(tree, child), model: await modelOf(tree, child) }).toEqual(
          before,
        )
        await pollUntil(
          'the spawned session to ask',
          () => chat.backBodies.length,
          n => n >= 1,
        )
        const backSystem = chat.backBodies[0]?.messages.find(message => message.role === 'system')
        expect(textOf(backSystem?.content)).toEqual(textOf(system?.content))
        const forked = chat.backBodies[0]!.messages.filter(message => message.role === 'user')
        expect(forked.map(message => textOf(message.content))).toContain('Plan a trip to Bergen')

        // 5. What the caller said and an errand: the spawned session is told once, with the errand's number.
        link.send({
          type: 'session.input_transcript.delta',
          start_ms: 0,
          end_ms: 900,
          delta: 'find a train to Bergen',
        })
        link.send({ type: 'session.delegation.created', offset_ms: 950, delegation: { id: 'd1' } })
        await pollUntil(
          'the errand handed over',
          () => chat.backBodies.length,
          count => count >= 2,
        )
        const told = chat.backBodies[1]!.messages.map(message => textOf(message.content)).filter(
          text => text.includes('find a train to Bergen'),
        )
        expect(told.map(text => text.includes('d1\nfind a train to Bergen'))).toEqual([true])

        // 6. The spawned session's answer is said into the call, and is in the anchor's log.
        await pollUntil(
          'the answer said',
          () =>
            link.heard.filter(message => message['type'] === 'session.commentary.append').length,
          count => count === 1,
        )
        expect(withoutIds(link.heard.slice(1))).toEqual([
          { type: 'session.commentary.append', delegation_id: 'd1', content: ANSWER },
        ])
        expect(reminders(await historyOf(tree, session), ANSWER)).toHaveLength(1)

        // 7. The call ends: the loop before is selected back; the spawned session is neither withdrawn nor archived.
        link.send({ type: 'session.closed', usage: { seconds: 30 } })
        link.close()
        await runs(tree, session, 2)
        expect(await loopOf(tree, session)).toEqual(before.loop)
        expect(await childrenOf(tree, session)).toEqual([[child, 'coding']])
        const made = await (await registryAs(tree, session)).made()
        expect(made.map(each => [each.session, each.stop, each.state === 'withdrawn'])).toEqual([
          [child, null, false],
        ])

        // 8. The next text run sees the call: the folded transcript and the spawned session's answer.
        const sent = await tree.cli([
          'send-input',
          '--session',
          session,
          '--text',
          'And the hotel?',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        await runs(tree, session, 3)
        const last = chat.anchorBodies.at(-1)!.messages.map(message => textOf(message.content))
        const folded = last.filter(text => text.startsWith('Live call '))
        // The call's reference is the Model's; the words around it are what the anchor's log made of the call.
        expect(folded.map(text => text.replace(/^Live call \[[^\]]*\]/u, 'Live call'))).toEqual([
          'Live call: the model handed over work d1.',
          'Live call, frames 2-2:\n[0-900] caller: find a train to Bergen',
          'Live call: it ended.',
        ])
        expect(last.filter(text => text.includes(ANSWER))).toHaveLength(1)
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'selects the loop before back when the upstream refuses to open the call, and says why',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const anchor = { id: '' }
      const upstream = liveUpstream(false)
      const chat = chatUpstream(anchor)
      const options = {
        script: chat.script,
        live: upstream.live,
        permission: 'bypass-permissions',
        unacknowledgedResults: 4,
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const session = await talked(tree, anchor)
        const before = await loopOf(tree, session)
        await call_(tree, session, 'leg-1')
        const entries = await runs(tree, session, 2)
        console.log(
          'REFUSED',
          JSON.stringify(
            entries
              .slice(-4)
              .map(e => [
                e.kind,
                textsOf(e.payload).join('|'),
                JSON.stringify(e.payload).slice(0, 300),
              ]),
          ),
        )
        const ended = reminders(entries, 'Live call').map(text =>
          text.replace(/^Live call \[[^\]]*\]/u, 'Live call'),
        )
        expect(ended).toEqual([
          'Live call: it failed: {"cause":"upstream-unavailable","diagnostic":"live-lost-before-open","upstreamStatus":null}.',
        ])
        expect(outcomesOf(entries)).toEqual(['completed', 'completed'])
        expect(await loopOf(tree, session)).toEqual(before)
        // The call is open once Model takes it; the upstream refuses after that, so the session was spawned already.
        const spawned = await pollUntil(
          'the spawned session created',
          () => childrenOf(tree, session),
          children => children.length > 0,
        )
        expect(spawned.map(([, definition]) => definition)).toEqual(['coding'])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'after the run on a call is cancelled, the next run selects back and fails; a retry is answered by the loop before',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const anchor = { id: '' }
      const upstream = liveUpstream()
      const chat = chatUpstream(anchor)
      const options = {
        script: chat.script,
        live: upstream.live,
        permission: 'bypass-permissions',
        unacknowledgedResults: 4,
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const session = await talked(tree, anchor)
        const before = await loopOf(tree, session)
        await call_(tree, session, 'leg-1')
        await pollUntil(
          'the call to open',
          () => upstream.links.length,
          count => count === 1,
        )
        const tenant = tenantOf(savedTenant(tree.home))
        const started = (await historyOf(tree, session)).filter(
          entry => entry.kind === 'run.started',
        )
        const run = String((started.at(-1)!.payload as { run: string }).run)
        const cancelled = await tree.clients.session['cancel-run']({
          tenant,
          session: sessionRef(session),
          controlId: 'cancel-the-call',
          run,
          urgency: 'graceful',
        } as never)
        expect(cancelled.outcome).toEqual('succeeded')
        await runs(tree, session, 2)
        expect(await loopOf(tree, session)).toEqual('live')
        const sent = await tree.cli(['send-input', '--session', session, '--text', 'Is it booked?'])
        expect(sent.status, sent.stderr).toBe(0)
        const third = await runs(tree, session, 3)
        const end = third.filter(entry => entry.kind === 'run.terminal').at(-1)?.payload as {
          end: { failure: { diagnostic: string } }
        }
        expect(end.end.failure.diagnostic).toEqual(
          'No call came to open. What the person typed goes back to the loop selected before.',
        )
        expect(outcomesOf(third)).toEqual(['completed', 'cancelled', 'failed'])
        expect(await loopOf(tree, session)).toEqual(before)
        const failed = third.filter(entry => entry.kind === 'run.started').at(-1)
        const retried = await tree.clients.session['retry-run']({
          tenant,
          session: sessionRef(session),
          controlId: 'retry-the-words',
          run: String((failed!.payload as { run: string }).run),
        } as never)
        expect(retried.outcome).toEqual('succeeded')
        const fourth = await runs(tree, session, 4)
        expect(outcomesOf(fourth)).toEqual(['completed', 'cancelled', 'failed', 'completed'])
        expect(await loopOf(tree, session)).toEqual(before)
        const asked = chat.anchorBodies.at(-1)!.messages.map(message => textOf(message.content))
        expect(asked.filter(text => text === 'Is it booked?')).toEqual(['Is it booked?'])
      })
      expect(exitCode).toBe(0)
    },
  )
})
