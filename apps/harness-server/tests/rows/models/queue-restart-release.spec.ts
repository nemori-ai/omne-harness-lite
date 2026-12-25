// @module-tag slow
// B2: a queued generation is submitted once and followed across a restart of the release tree.
// The first run submits and stops; the second run follows the written job, takes the product from
// the submission's own host with the credential, stores one image and wakes the session with it.
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTreeRuns, pollUntil, textsOf } from '../../support/release-tree.ts'
import { digestOf, noisePng } from '../media-access/support.ts'
import { answersOf, turnOnFor } from './support.ts'

const FAL_MODEL = 'fal-ai/flux/schnell'
const PROMPT = 'queue-restart-prompt: a red bicycle leaning on a white wall'
const PICTURE = noisePng(8, 6)
const JOB = 'job-queue-restart-1'
const STATUS = '/fal-job/status'
const RESULT = '/fal-job/result'
const CANCEL = '/fal-job/cancel'
const PRODUCT = '/fal-job/product.png'
const SUBMISSION_PATH = `/api/v1/chat/completions/${FAL_MODEL}`
const UNITS = '1.05'

/** Waits at most `ms` for a condition that a broken path would never reach, and says what it saw. */
async function until<T>(
  what: string,
  read: () => T | Promise<T>,
  done: (value: T) => boolean,
  ms = 120_000,
): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > deadline) throw new Error(`${what} did not happen: ${JSON.stringify(value)}`)
    await new Promise(done => setTimeout(done, 200))
  }
}

const json = (body: unknown, status = 200, headers?: Record<string, string>): GatewayAnswer => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
  ...(headers === undefined ? {} : { headers }),
})

const direct = (command: string, params: Record<string, unknown>, intent?: string) =>
  ({
    tool: 'Models',
    arguments: { command, params, ...(intent === undefined ? {} : { intent }) },
  }) satisfies PlannedCall

/** The fal queue of a scripted gateway: one submission, then a status that flips when the test says. */
function queue() {
  const submissions: unknown[] = []
  let status: 'IN_QUEUE' | 'COMPLETED' = 'IN_QUEUE'
  const answers: string[] = []
  const script: GatewayScript = request => {
    if (request.path === SUBMISSION_PATH) {
      submissions.push(request.posted)
      return json({
        status: 'IN_QUEUE',
        request_id: JOB,
        response_url: `${request.origin}${RESULT}`,
        status_url: `${request.origin}${STATUS}`,
        cancel_url: `${request.origin}${CANCEL}`,
        logs: null,
        metrics: {},
        queue_position: 1,
      })
    }
    if (request.path === STATUS) {
      answers.push(request.path)
      return status === 'IN_QUEUE' ? json({ status }, 202) : json({ status })
    }
    if (request.path === RESULT)
      return json(
        {
          images: [
            {
              url: `${request.origin}${PRODUCT}`,
              content_type: 'image/png',
              width: 8,
              height: 6,
            },
          ],
          seed: 7,
          has_nsfw_concepts: [false],
        },
        200,
        { 'x-fal-billable-units': UNITS },
      )
    if (request.path === CANCEL) return json({ status: 'CANCELLATION_REQUESTED' }, 202)
    if (request.path === PRODUCT)
      return {
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(PICTURE) as unknown as string,
      }
    return plannedFollowing(request)
  }
  return {
    script,
    submissions,
    answers,
    submitForCompletion: () => {
      status = 'COMPLETED'
    },
  }
}

describe('a queued generation across a restart of the release tree (C2, C6)', () => {
  it(
    'submits once, follows the written job after the restart, stores one image and wakes the session',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const fal = queue()
      const options = {
        script: fal.script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        beforeRun: async (run: number) => {
          if (run === 1) fal.submitForCompletion()
        },
      }
      let session = ''
      let held: Record<string, string> = {}
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          const created = await tree.cli([
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          ])
          expect(created.status, created.stderr).toBe(0)
          session = String(
            (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
          )
          const tenant = tenantOf(savedTenant(tree.home))
          await turnOnFor(tree, tenant, 'fal', FAL_MODEL)
          // The run stays open across the restart: the call is in the background when the service stops.
          const sent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            plan([
              direct(
                'generate',
                { model: FAL_MODEL, parameters: { prompt: PROMPT, aspectRatio: '1:1' } },
                'draw a bicycle',
              ),
            ]),
          ])
          expect(sent.status, sent.stderr).toBe(0)
          // A follow means the handle was saved with the submission: the receiver only follows a written job.
          await until(
            'the submission to be saved and followed',
            async () => ({ submissions: fal.submissions.length, answers: fal.answers.length }),
            saved => saved.submissions > 0 && saved.answers > 0,
          )
          expect(fal.submissions[0]).toEqual({
            prompt: PROMPT,
            image_size: 'square',
          })
        },
        async tree => {
          const reminders = await pollUntil(
            'the outcome of the queued generation to come back',
            async () =>
              (await historyOf(tree, session)).filter(
                entry =>
                  entry.kind === 'message.system_reminder' &&
                  textsOf(entry).some(text => text.includes('done Models generate')),
              ),
            found => found.length > 0,
          )
          expect(fal.submissions).toHaveLength(1)
          const [receipt] = answersOf(textsOf(reminders).join('\n'), 'generate')
          expect(receipt).toEqual({
            model: FAL_MODEL,
            products: [
              {
                kind: 'image',
                ref: {
                  storage: expect.any(String),
                  key: expect.any(String),
                  mediaType: 'image/png',
                  bytes: String(PICTURE.byteLength),
                  digest: digestOf(PICTURE),
                },
                facts: { kind: 'image', widthPixels: 8, heightPixels: 6 },
              },
            ],
            usage: [{ name: 'billable', state: 'known', lexeme: UNITS, unit: 'megapixel' }],
            cost: [{ state: 'unknown', unit: 'usd', source: 'billable' }],
          })
          const blocks = reminders.flatMap(entry => {
            const message = (entry.payload as { message?: { blocks?: unknown[] } }).message
            return message?.blocks ?? []
          })
          const images = blocks.filter(
            (block): block is Record<string, unknown> =>
              typeof block === 'object' &&
              block !== null &&
              (block as { kind?: string }).kind === 'image',
          )
          expect(images).toHaveLength(1)
          held = images[0]?.['ref'] as Record<string, string>
          const history = JSON.stringify(await historyOf(tree, session))
          expect(history).not.toContain(Buffer.from(PICTURE).toString('base64').slice(0, 24))
          expect(history).not.toContain('queue.fal.run')
          // C5: the per-call record lists the units the upstream billed, in the unit of the model record, its cost unknown.
          type Entry = {
            source: string
            consumer: { purpose: string }
            usage: unknown
            cost: unknown
          }
          type Page = { body: { entries: Entry[]; next: string | null } }
          const span = [
            '--since',
            new Date(Date.now() - 3_600_000).toISOString(),
            '--before',
            new Date(Date.now() + 3_600_000).toISOString(),
          ]
          const entries: Entry[] = []
          for (
            let after: string | null = null, pages = 0;
            pages === 0 || after !== null;
            pages += 1
          ) {
            const more = after === null ? [] : ['--after', after]
            const read = await tree.cli([
              'list-usage-records',
              ...span,
              '--session',
              session,
              ...more,
            ])
            const page = (JSON.parse(read.stdout) as Page).body
            entries.push(...page.entries)
            after = page.next
          }
          const generation = entries.filter(
            entry => entry.source === 'model' && entry.consumer.purpose === 'generate',
          )
          expect(generation).toHaveLength(1)
          expect(generation[0]?.usage).toEqual([
            { name: 'billable', state: 'known', lexeme: UNITS, unit: 'megapixel' },
          ])
          expect(generation[0]?.cost).toEqual({ state: 'unknown' })
        },
      ])
      expect(exitCodes).toEqual([0, 0])
      expect(held['mediaType']).toBe('image/png')
    },
  )
})
