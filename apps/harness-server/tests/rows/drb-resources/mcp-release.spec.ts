// @module-tag slow
// Starts the release tree, holds a mail thread of an MCP endpoint in a DRB, sends through it, and follows the thread.
import { afterEach, describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import {
  notificationInboxKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { modernPeer, type ModernPeer } from '../mcp/peer.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { drbsAs } from './person.ts'

type Call = Readonly<{ tool: string; command: string; params: Record<string, unknown> }>
type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>

const plan = (calls: readonly Call[]) => `PLAN ${JSON.stringify(calls)} END`
const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
const planned = toolCallsByRequest(body => {
  const { messages } = JSON.parse(body) as { messages: readonly Message[] }
  const at = messages.findLastIndex(
    message => message.role === 'user' && /PLAN /u.test(textOf(message)),
  )
  const found = at < 0 ? null : /PLAN (.*) END/su.exec(textOf(messages[at]!))?.[1]
  if (found === null || found === undefined) return []
  if (messages.slice(at + 1).some(message => message.role === 'assistant')) return []
  const text =
    typeof messages[at]!.content === 'string' ? found : (JSON.parse(`"${found}"`) as string)
  return (JSON.parse(text) as readonly Call[]).map((call, index) => ({
    id: `call_${String(at)}_${String(index)}`,
    tool: call.tool,
    arguments: JSON.stringify({ command: call.command, intent: 'test call', params: call.params }),
  }))
})

const PERSON = { kind: 'person' } as const
// What the peer's schema of send_reply is once the thread the member binds is taken out.
const SEND_PARAMETERS = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  properties: { text: { type: 'string' } },
  required: ['text'],
}
const peers: ModernPeer[] = []
afterEach(async () => {
  await Promise.all(peers.splice(0).map(peer => peer.close()))
})

async function ran(tree: ReleaseTree, args: readonly string[]): Promise<string> {
  const done = await tree.cli(args)
  expect(done.status, `${args.join(' ')}: ${done.stdout}${done.stderr}`).toBe(0)
  return done.stdout
}

function owner(tree: ReleaseTree) {
  const tenant = tenantCodec.encode(tree.registrar().tenant)
  if (!tenant.ok) throw new Error('fixture: the tenant')
  return {
    tenant: tenantIdSchema.parse(tenant.value),
    subject: null,
    actor: { kind: 'owner' },
  } as const
}

async function inbox(tree: ReleaseTree, source: string) {
  const page = await tree.scope.get(notificationInboxKey)?.list(owner(tree), {
    recipient: PERSON,
    filter: 'all',
    after: null,
    limit: 50,
  })
  if (page?.kind !== 'done') return page?.kind ?? 'absent'
  return page.value.entries
    .filter(each => each.source === source)
    .map(each => each.identity.eventId)
    .sort()
}

/** The endpoint mail at the peer, and a session of the coding definition that made and uses a DRB of its thread t-42. */
async function mailInDrb(tree: ReleaseTree, peer: ModernPeer) {
  const data = '{"name":"mail","transport":"streamable-http","auth":"none"}'
  await ran(tree, ['asset', 'create', 'mcp:mail', '--data', data])
  await ran(tree, ['setting', 'set', 'mcp:mail', 'target', '--value', JSON.stringify(peer.target)])
  await ran(tree, ['setting', 'set', 'mcp:mail', 'program-calls', '--value', 'true'])
  await ran(tree, ['mcp', 'refresh', 'mail'])
  const created = JSON.parse(await ran(tree, ['create-session', '--definition', 'coding'])) as {
    body: { session: string }
  }
  const session = created.body.session
  let runs = 0
  const send = (calls: readonly Call[]) =>
    ran(tree, ['send-input', '--session', session, '--text', plan(calls)])
  const ended = async () => {
    runs += 1
    const entries = await pollUntil(
      `${String(runs)} runs end`,
      () => historyOf(tree, session),
      seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
    )
    return toolResults(entries).at(-1) ?? ''
  }
  const step = async (...calls: readonly Call[]) => {
    await send(calls)
    return ended()
  }
  const made = await step(
    drbCall('create', {
      title: 'poster',
      purpose: 'ask Zhang San about the size',
      scope: '',
      members: [
        {
          ref: { kind: 'mcp.endpoint', identity: 'mail', scope: { thread: 't-42' } },
          role: { name: 'thread', purpose: 'the mail thread with Zhang San' },
        },
      ],
      request: 'make-poster',
      use: true,
    }),
  )
  expect(made).toMatch(/^done DRB create/u)
  return { session, step, send, ended }
}

async function mailPeer() {
  const peer = await modernPeer([], { mail: true })
  peers.push(peer)
  return peer
}

/** Sets the tenant's value of the gate of the endpoint mail, as a person does in the settings. */
async function setMailGate(tree: ReleaseTree, pick: 'deny' | 'ask' | 'auto') {
  const face = faceOf(tree)
  const { principal, tenant } = await loginAccess(tree)
  const owner = { kind: 'asset', category: 'mcp', name: 'mail' } as const
  const item = { principal, tenant, owner, item: 'invoke' }
  const before = await face.describe(item)
  if (before.kind !== 'described') throw new Error(JSON.stringify(before))
  const written = await face.set({
    ...item,
    operation: `mail-gate-${pick}`,
    expectedRevision: before.item.revision,
    value: { kind: 'permission', pick },
  })
  expect(written).toMatchObject({ kind: 'written' })
}

const drbCall = (command: string, params: Record<string, unknown>): Call => ({
  tool: 'DRB',
  command,
  params,
})
const sending = (request: string, thread?: string) =>
  drbCall('do', {
    operation: 'thread.send_reply',
    input: { text: 'Is the size right?', ...(thread === undefined ? {} : { thread }) },
    request,
  })

describe('a mail thread of an MCP endpoint as a member of a DRB, on the release tree', () => {
  it(
    'sends in the thread through the DRB, answers not known when the receipt is lost, recalls the same request without a second mail, and its changes are the replies in that thread only',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const peer = await modernPeer([], {
        events: [
          {
            name: 'reply.received',
            description: 'a reply came in a thread',
            delivery: ['poll', 'push'],
            inputSchema: { type: 'object', properties: { thread: { type: 'string' } } },
            payloadSchema: { type: 'object' },
          },
        ],
        mail: true,
      })
      peers.push(peer)
      const options = { script: planned, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { step } = await mailInDrb(tree, peer)
        const shownText = await step(drbCall('show', {}))
        const shown = JSON.parse(shownText.slice(shownText.indexOf('{'))) as {
          members: readonly Record<string, unknown>[]
        }
        const [member] = shown.members
        expect(member?.['availability']).toEqual({ state: 'ready' })
        expect(member?.['operations']).toEqual([
          {
            name: 'send_reply',
            summary: 'Sends a reply in a mail thread.',
            parameters: SEND_PARAMETERS,
            effect: 'external',
            conditions: [],
          },
        ])

        const outside = await step(sending('mail-0', 't-43'))
        expect(outside).toMatch(/out-of-scope/u)
        expect(peer.mail.sent()).toEqual([])

        peer.mail.lose(true)
        const lost = await step(sending('mail-1'))
        expect(lost).toMatch(/^it is not known whether the call was made or how it ended/u)
        expect(peer.mail.sent()).toEqual([{ thread: 't-42', text: 'Is the size right?' }])
        peer.mail.lose(false)
        const again = await step(sending('mail-1'))
        expect(again).toMatch(/"recalled":true/u)
        expect(peer.mail.sent()).toEqual([{ thread: 't-42', text: 'Is the size right?' }])

        const changes = member?.['changes'] as
          | Readonly<{ state: 'observable'; source: string; filter: object }>
          | undefined
        if (changes?.state !== 'observable') throw new Error(JSON.stringify(changes))
        expect(changes.filter).toEqual({ filter: { thread: { equals: 't-42' } } })
        const subscriptions = tree.scope.get(notificationSubscriptionsKey)
        // The kind reaches a person weak by default: only the thread of the member means the rest is not received.
        const off = await subscriptions?.set(owner(tree), {
          recipient: PERSON,
          source: changes.source,
          type: 'reply.received',
          scope: { kind: 'all' },
          level: 'off',
          note: null,
          term: { kind: 'standing' },
        } as never)
        expect(off?.kind).toBe('done')
        const set = await subscriptions?.set(owner(tree), {
          recipient: PERSON,
          source: changes.source,
          type: 'reply.received',
          scope: { kind: 'all' },
          ...changes.filter,
          level: 'weak',
          note: null,
          term: { kind: 'standing' },
        } as never)
        expect(set?.kind).toBe('done')
        await pollUntil(
          'the stream to be open',
          async () => peer.log.open(),
          open => open === 1,
        )
        const inThread = peer.log.emit('reply.received', { thread: 't-42', text: 'Yes' })
        peer.log.emit('reply.received', { thread: 't-43', text: 'Another' })
        const later = peer.log.emit('reply.received', { thread: 't-42', text: 'Send the file' })
        const seen = await pollUntil(
          'the two replies in t-42 in the inbox',
          () => inbox(tree, changes.source),
          all => Array.isArray(all) && all.length >= 2,
        )
        expect(seen).toEqual([inThread, later].sort())
      })
      expect(exitCode).toBe(0)
    },
  )
})

/** What a release card asks a person to judge: all of it but who made the call. */
const judged = (card: Awaited<ReturnType<typeof pendingCard>>) => {
  const { origin, ...question } = card.question as unknown as Record<string, unknown>
  return [question, Object.keys(origin as object)]
}

describe('S-DRB04: an operation through the DRB passes the gate of the action it makes', () => {
  it(
    'asks with the card a direct call of the same action asks with, and sends nothing through the DRB once the gate is set to deny',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const peer = await mailPeer()
      const options = { script: planned, permission: 'auto_permission' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { session, send, ended } = await mailInDrb(tree, peer)
        await send([sending('mail-1')])
        const through = await pendingCard(tree, session, 'mcp__mail send_reply through DRB')
        await answerCard(tree, through, ['--option', 'deny-once'], 'deny-through')
        await ended()
        const direct = {
          tool: 'Tools',
          command: 'execute',
          params: {
            name: 'mcp__mail',
            command: 'send_reply',
            arguments: { thread: 't-42', text: 'Is the size right?' },
          },
        }
        await send([direct])
        const straight = await pendingCard(tree, session, 'mcp__mail send_reply called directly')
        await answerCard(tree, straight, ['--option', 'deny-once'], 'deny-direct')
        await ended()
        const [question, made] = judged(straight)
        expect([judged(through), made]).toEqual([
          [question, ['session', 'agent', 'program']],
          ['session', 'agent'],
        ])
        expect(peer.mail.sent()).toEqual([])

        await setMailGate(tree, 'deny')
        await send([sending('mail-2')])
        const denied = await ended()
        expect([denied, await tree.cards({ sessionRef: session, states: ['pending'] })]).toEqual([
          'refused refused-by-tool: permission-policy. Next: the gate of the tool itself decides this.\nThe tool reported that this call failed; the text above says why.',
          [],
        ])
        expect(peer.mail.sent()).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )
})

const REQUEST_REQUIRED =
  'refused request-required: this operation has an effect outside: it takes a request key. Next: give request: your own id of this one act, the same again when you ask what became of it.'

describe('S-DRB05: an operation with an effect outside takes a request key', () => {
  it(
    'refuses one without a key and says to give one, to the agent through the tool and to a person through drbs/v2, and sends nothing',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const peer = await mailPeer()
      const options = { script: planned, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { step } = await mailInDrb(tree, peer)
        const operation = 'thread.send_reply'
        const input = { text: 'Is the size right?' }
        const byAgent = await step(drbCall('do', { operation, input }))
        const asPerson = drbsAs(tree)
        const listed = await asPerson('list', { state: 'open', text: '', limit: 10 })
        const drb = (listed.body['drbs'] as readonly Readonly<{ id: string }>[])[0]!.id
        const byPerson = await asPerson('do', { drb, operation, input, request: null })
        expect([byAgent, byPerson, peer.mail.sent()]).toEqual([
          `${REQUEST_REQUIRED}\nThe tool reported that this call failed; the text above says why.`,
          {
            outcome: 'invalid',
            body: {
              code: 'request-required',
              reason: 'this operation has an effect outside: it takes a request key',
              next: 'give request: your own id of this one act, the same again when you ask what became of it',
            },
          },
          [],
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
