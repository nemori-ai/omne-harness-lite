// @module-tag slow
// Starts the release tree: a tenant turns the batch interface on for Models. Two clocks run on a chat, how long it holds
// the turn and how long its batch is given; each of the four orders they can pass in is one session here, and what the
// agent reads of each says why the call moved, which way its question goes and which way it really went.
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { batching } from '../../support/batches-script.ts'
import { command, planner, plannedFollowing } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolLedger } from '../../support/release-tree.ts'
import { answersOf, broughtBack, sessionOn, setItem } from './support.ts'

const BATCHED = 'anthropic/claude-haiku-5.5'
const NOT_BATCHED = 'anthropic/claude-sonnet-5.6'
const MINUTE = 60_000

const noteFor = (wait: string) =>
  `Models chat asks anthropic/claude-haiku-5.5 through the provider's batch interface first, as the tenant set for Models: it costs less and often takes several minutes. If the batch fails or gives nothing within ${wait}, the same question goes out by itself as a normal request.`
const movedFor = (
  wait: string,
) => `This call moved to the background: it had waited 1 second in the foreground, the limit set for Models. It is the same call, still running; nothing was sent again, and this message is not its result.
${noteFor(wait)}
Its outcome will arrive as a system reminder that names this background call, and wakes you if your turn has ended. Go on with other work, or end your turn when there is none: you need not check on it. Do not make the same call again.`
const BY_BATCH =
  /^It went through the batch interface and took [\d a-z]+; cost: 0\.0006 openrouter-credit\.$/u
const AFTER_BATCH =
  /^The batch interface gave no answer: nothing came in the time the tenant allows\. It may still be charged; what it costs is not known yet\. The question then went as a normal request and took [\d a-z]+; cost: .+\.$/u

/** A request without what names its session, its messages and its moment, and how often a block was told before. */
const nameless = (body: string): string =>
  body.replace(
    /[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{16,}|\d{4}-\d\d-\d\d[T ][\d:.]+Z?|\d{5,}|(?<= revision=\\*")\d+/gu,
    '#',
  )

describe('a Models chat with the batch interface on, on the release tree (C6, C8, C10)', () => {
  it(
    'goes to the background and to a normal request by two clocks that do not touch each other, and says what happened',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const plain: string[] = []
      const sent: [probe: string, body: string][] = []
      const normally: string[] = []
      const chats: GatewayScript = request => {
        plain.push(`${request.method} ${request.path}`)
        const probe = /probe-\w+/u.exec(request.asked.transcript)?.[0]
        const { path, asked } = request
        if (asked.model === BATCHED) normally.push(asked.last?.text ?? '')
        if (probe !== undefined)
          sent.push([probe, nameless(JSON.stringify([path, asked]).replaceAll(probe, ''))])
        return plannedFollowing(request)
      }
      const batches = batching(chats, {
        refuses: asked => (asked.mentions('refused at once') ? 'No batch variant today.' : null),
      })
      const options = {
        script: batches.script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        // The batches still out and the next turns of the main loops share one tenant's Model calls.
        unacknowledgedResults: 8,
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const tenant = tenantOf(savedTenant(tree.home))
        const ask = planner(tree)
        const chat = (prompt: string, model = BATCHED) =>
          command('Models', 'chat', { model, prompt }, 'ask another model')
        const probed = async (words: string) => {
          const said = await ask(await sessionOn(tree), [
            command('Models', 'inspect', { model: words }),
            command('Models', 'decide', { model: words, ask: {} }, 'ask another model'),
          ])
          expect(said).toContain(words)
          return sent.flatMap(([probe, body]) => (probe === words ? [body] : []))
        }
        const off = await probed('probe-off')
        await setItem(tree, tenant, 'Models', 'batchFirst', true)
        const on = await probed('probe-on')
        expect(on.length).toBeGreaterThan(1)
        expect(on).toEqual(off)
        const waits = async (batch: number, front: number) => {
          await setItem(tree, tenant, 'Models', 'batchWaitMs', batch)
          await setItem(tree, tenant, 'Models', 'backgroundAfterMs', front)
        }
        await waits(10 * MINUTE, 10 * MINUTE)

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
        expect(direct?.['went']).toMatch(/^It went as a normal request and took [\d a-z]+; cost: /u)
        expect(batches.submissions('a prime')).toEqual([])

        // Only the clock of the batch passes: the call still holds the turn, and its normal request answers it.
        await waits(MINUTE, 10 * MINUTE)
        const second = await sessionOn(tree)
        const waited = ask(second, [chat('batch-late: name one prime')])
        await pollUntil(
          'the second batch to be submitted',
          async () => batches.submissions('batch-late'),
          found => found.length === 1,
        )

        // The clock of the turn passes: the call moves, and nothing of its question is sent again.
        await waits(10 * MINUTE, 1000)
        const third = await sessionOn(tree)
        const moved = await ask(third, [chat('batch-moved: name one prime')])
        expect(moved).toContain(movedFor('10 minutes'))
        expect(batches.submissions('batch-moved')).toHaveLength(1)
        batches.finish('batch-moved', 'eleven')
        expect(answersOf(await broughtBack(tree, third, 'done Models chat'), 'chat')).toEqual([
          { model: BATCHED, reply: 'eleven', went: expect.stringMatching(BY_BATCH) },
        ])

        // Both pass: the call is in the background when its batch is given up.
        await waits(MINUTE, 1000)
        const fourth = await sessionOn(tree)
        expect(await ask(fourth, [chat('batch-both: name one prime')])).toContain(
          movedFor('1 minute'),
        )
        expect(answersOf(await broughtBack(tree, fourth, 'done Models chat'), 'chat')).toEqual([
          { model: BATCHED, reply: 'done', went: expect.stringMatching(AFTER_BATCH) },
        ])
        expect(answersOf(await waited, 'chat')).toEqual([
          { model: BATCHED, reply: 'done', went: expect.stringMatching(AFTER_BATCH) },
        ])
        expect(batches.told.filter(each => each.startsWith('cancel'))).toHaveLength(2)

        // A question goes out normally once if its batch gave nothing, and never while the batch still answers it. Each
        // chat waits for one Model call, whatever ways it went.
        expect(normally.toSorted()).toEqual([
          'batch-both: name one prime',
          'batch-late: name one prime',
          'refused at once: a prime',
        ])
        const calls = toolLedger(tree.storageRoot).filter(
          row => row.tool === 'Models' && row.waits.length > 0,
        )
        expect(calls).not.toEqual([])
        expect(calls.map(call => call.waits.length)).toEqual(calls.map(() => 1))

        // Nothing but a Models chat went to the batch interface.
        expect(plain.some(each => each.includes('/batches'))).toBe(false)
      })
      expect(exitCode).toBe(0)
    },
  )
})
