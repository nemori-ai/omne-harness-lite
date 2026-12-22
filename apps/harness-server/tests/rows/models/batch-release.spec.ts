// @module-tag slow
// Starts the release tree: a tenant turns the batch interface on for Models. Two clocks run on a chat, how long it holds
// the turn and how long its batch is given; each of the four orders they can pass in is one session here, and what the
// agent reads of each says why the call moved, which way its question goes and which way it really went.
import type { TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { batching } from '../../support/batches-script.ts'
import { command, planner, plannedFollowing } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  toolLedger,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { answersOf, modelCallOf } from './support.ts'

const BATCHED = 'anthropic/claude-haiku-5.5'
const NOT_BATCHED = 'anthropic/claude-sonnet-5.6'
const MINUTE = 60_000

/** Sets one item of the Models settings for the tenant, as the settings page does. */
async function set(tree: ReleaseTree, tenant: TenantId, item: string, value: boolean | number) {
  const { assets } = tree.clients
  const owner = { kind: 'asset', category: 'tool', name: 'Models' } as const
  const described = await assets['describe-setting']({ tenant, owner, item })
  if (described.outcome !== 'succeeded') throw new Error(`describe ${item}: ${described.outcome}`)
  const written = await assets['set-setting']({
    tenant,
    owner,
    item,
    operation: `set-${item}-${String(value)}`,
    expectedRevision: described.body.item.revision,
    value: {
      kind: 'ordinary',
      value:
        typeof value === 'boolean'
          ? { kind: 'boolean', value }
          : { kind: 'number', lexeme: String(value) },
    },
  })
  expect(written).toMatchObject({ outcome: 'succeeded' })
}

async function sessionOn(tree: ReleaseTree): Promise<string> {
  const created = await tree.cli(['create-session', '--definition', 'coding'])
  expect(created.status, created.stderr).toBe(0)
  return String((JSON.parse(created.stdout) as { body: { session: string } }).body.session)
}

/** The outcome of a call that went to the background, as the reminder that brings it says it. */
async function broughtBack(tree: ReleaseTree, session: string): Promise<string> {
  const found = await pollUntil(
    'the outcome of the chat to come back to the session',
    async () =>
      (await historyOf(tree, session))
        .filter(entry => entry.kind === 'message.system_reminder')
        .flatMap(textsOf)
        .filter(text => text.includes('done Models chat')),
    texts => texts.length > 0,
  )
  return found.join('\n')
}

const NOTE =
  "Models chat asks anthropic/claude-haiku-5.5 through the provider's batch interface first, as the tenant set for Models: it costs less and often takes several minutes. If the batch fails or gives nothing within 1 minute, the same question goes out by itself as a normal request."
const MOVED = `This call moved to the background: it had waited 1 second in the foreground, the limit set for Models. It is the same call, still running; nothing was sent again, and this message is not its result.
${NOTE}
Its outcome will arrive as a system reminder that names this background call. Go on with other work, and do not make the same call again.`
const BY_BATCH =
  /^It went through the batch interface and took \d+ s; cost: 0\.0006 openrouter-credit\.$/u
const AFTER_BATCH =
  /^The batch interface gave no answer: nothing came in the time the tenant allows\. It may still be charged; what it costs is not known yet\. The question then went as a normal request and took \d+ s; cost: .+\.$/u

describe('a Models chat with the batch interface on, on the release tree (C6, C8, C10)', () => {
  it(
    'goes to the background and to a normal request by two clocks that do not touch each other, and says what happened',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const plain: string[] = []
      const chats: GatewayScript = request => {
        plain.push(`${request.method} ${request.path}`)
        return plannedFollowing(request)
      }
      const batches = batching(chats, {
        refuses: asked => (asked.mentions('refused at once') ? 'No batch variant today.' : null),
      })
      const options = {
        script: batches.script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const ask = planner(tree)
        const chat = (prompt: string, model = BATCHED) =>
          command('Models', 'chat', { model, prompt }, 'ask another model')
        await set(tree, tenant, 'batchFirst', true)
        await set(tree, tenant, 'batchWaitMs', MINUTE)

        // Neither clock passes: the answer of the batch is the result of the call.
        const first = await sessionOn(tree)
        const quick = ask(first, [chat('batch-quick: name one prime')])
        await pollUntil(
          'the batch to be submitted',
          async () => batches.submissions('batch-quick'),
          found => found.length === 1,
        )
        batches.finish('batch-quick', 'seven')
        expect(answersOf(await quick, 'chat')).toEqual([
          { model: BATCHED, reply: 'seven', went: expect.stringMatching(BY_BATCH) },
        ])
        await pollUntil(
          'the provider to be asked to keep the batch no longer',
          async () => batches.told,
          told => told.includes('drop batch-1'),
        )

        // A refused batch and a model with none go as normal requests at once.
        const [refused] = answersOf(await ask(first, [chat('refused at once: a prime')]), 'chat')
        expect(refused).toEqual({
          model: BATCHED,
          reply: 'done',
          went: expect.stringMatching(
            /^The batch interface gave no answer: http-400: No batch variant today\.\. It was not accepted, so nothing is charged for it\. The question then went as a normal request/u,
          ),
        })
        const [direct] = answersOf(await ask(first, [chat('a prime', NOT_BATCHED)]), 'chat')
        expect(direct?.['went']).toMatch(/^It went as a normal request and took \d+ s; cost: /u)
        expect(batches.submissions('a prime')).toEqual([])

        // Only the clock of the batch passes: the call still holds the turn, and its normal request answers it.
        await set(tree, tenant, 'backgroundAfterMs', 10 * MINUTE)
        const second = await sessionOn(tree)
        const waited = ask(second, [chat('batch-late: name one prime')])
        await pollUntil(
          'the second batch to be submitted',
          async () => batches.submissions('batch-late'),
          found => found.length === 1,
        )

        // The clock of the turn passes: the call moves, and nothing of its question is sent again.
        await set(tree, tenant, 'backgroundAfterMs', 1000)
        const third = await sessionOn(tree)
        const moved = await ask(third, [chat('batch-moved: name one prime')])
        expect(moved).toContain(MOVED)
        expect(batches.submissions('batch-moved')).toHaveLength(1)
        batches.finish('batch-moved', 'eleven')
        expect(answersOf(await broughtBack(tree, third), 'chat')).toEqual([
          { model: BATCHED, reply: 'eleven', went: expect.stringMatching(BY_BATCH) },
        ])

        // Both pass: the call is in the background when its batch is given up.
        const fourth = await sessionOn(tree)
        expect(await ask(fourth, [chat('batch-both: name one prime')])).toContain(MOVED)
        expect(answersOf(await broughtBack(tree, fourth), 'chat')).toEqual([
          { model: BATCHED, reply: 'done', went: expect.stringMatching(AFTER_BATCH) },
        ])
        expect(answersOf(await waited, 'chat')).toEqual([
          { model: BATCHED, reply: 'done', went: expect.stringMatching(AFTER_BATCH) },
        ])
        expect(batches.told.filter(each => each.startsWith('cancel'))).toHaveLength(2)

        // Each chat is one Model call, whatever ways it went.
        const calls = toolLedger(tree.storageRoot).filter(
          row => row.tool === 'Models' && row.waits.length > 0,
        )
        expect(calls).toHaveLength(6)
        const kept = await modelCallOf(tree, tenant, first, calls[0]?.call ?? '', 'chat')
        expect(kept.phase).toBe('settled')

        // Nothing but a Models chat went to the batch interface.
        expect(plain.some(each => each.includes('/batches'))).toBe(false)
      })
      expect(exitCode).toBe(0)
    },
  )
})
