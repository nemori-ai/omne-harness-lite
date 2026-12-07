// @module-tag slow
// B3: a video generation is submitted once and followed across a restart of the release tree.
// The first run submits and stops while the job is pending; the second run follows the written job,
// takes the video from the answer's own address, stores one video and wakes the session with it.
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-calls.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTreeRuns, pollUntil, textsOf } from '../../support/release-tree.ts'
import { digestOf } from '../media-access/support.ts'
import { answersOf, turnOnFor } from './support.ts'

const MODEL = 'google/veo-3.1-lite'
const PROMPT = 'video-restart-prompt: a paper boat drifting on a calm lake at sunset'
const VIDEO = new Uint8Array([
  0x00,
  0x00,
  0x00,
  0x18,
  ...new TextEncoder().encode('ftypisom'),
  1,
  2,
  3,
])
const JOB = 'gen-vid-restart-1'
const POLL = `/api/v1/videos/${JOB}`
const CONTENT_PATH = `${POLL}/content`
const CONTENT = `${CONTENT_PATH}?index=0`
const SUBMISSION = '/api/v1/chat/completions'
const COST = 0.12

/** Whether a request is the video submission: the videos interface is addressed as routed, the body names the model. */
const submitsVideo = (request: { path: string; rawBody: string }): boolean => {
  if (request.path !== SUBMISSION) return false
  try {
    const sent: unknown = JSON.parse(request.rawBody)
    return typeof sent === 'object' && sent !== null && Reflect.get(sent, 'model') === MODEL
  } catch {
    return false
  }
}

const json = (body: unknown, status = 200): GatewayAnswer => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const direct = (command: string, params: Record<string, unknown>, intent?: string) =>
  ({
    tool: 'Models',
    command,
    params,
    ...(intent === undefined ? {} : { intent }),
  }) satisfies PlannedCall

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

/** The videos interface of a scripted gateway: one submission, pending until the test says completed. */
function videos() {
  const submissions: string[] = []
  const answers: string[] = []
  let status: 'pending' | 'completed' = 'pending'
  const script: GatewayScript = request => {
    if (submitsVideo(request)) {
      submissions.push(request.rawBody)
      return json({ id: JOB, polling_url: `${request.origin}${POLL}`, status: 'pending' }, 202)
    }
    if (request.path === POLL) {
      answers.push(request.path)
      return status === 'pending'
        ? json({ status })
        : json({
            status: 'completed',
            unsigned_urls: [`${request.origin}${CONTENT}`],
            urls: [`${request.origin}/api/v1/videos/media/token`],
            usage: { cost: COST, is_byok: false },
          })
    }
    if (request.path === CONTENT_PATH)
      return {
        status: 200,
        contentType: 'video/mp4',
        body: Buffer.from(VIDEO) as unknown as string,
      }
    return plannedFollowing(request)
  }
  return {
    script,
    submissions,
    answers,
    complete: () => {
      status = 'completed'
    },
  }
}

describe('a video generation across a restart of the release tree (C3, C5, C6)', () => {
  it(
    'submits once, follows the written job after the restart, stores one video and wakes the session',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const video = videos()
      const options = {
        script: video.script,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        beforeRun: async (run: number) => {
          if (run === 1) video.complete()
        },
      }
      let session = ''
      let held: Record<string, string> = {}
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          const created = await tree.cli(['create-session', '--definition', 'coding'])
          expect(created.status, created.stderr).toBe(0)
          session = String(
            (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
          )
          const tenant = tenantOf(savedTenant(tree.home))
          await turnOnFor(tree, tenant, 'openrouter', MODEL)
          // The run stays open across the restart: the call is in the background when the service stops.
          const sent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            plan([
              direct(
                'generate',
                {
                  model: MODEL,
                  parameters: { prompt: PROMPT, durationSeconds: '4', resolution: '720p' },
                },
                'make a short video',
              ),
            ]),
          ])
          expect(sent.status, sent.stderr).toBe(0)
          // A follow means the handle was saved with the submission: the receiver only follows a written job.
          await until(
            'the submission to be saved and followed',
            async () => ({ submissions: video.submissions.length, answers: video.answers.length }),
            saved => saved.submissions > 0 && saved.answers > 0,
          )
          expect(video.submissions).toHaveLength(1)
        },
        async tree => {
          const reminders = await pollUntil(
            'the outcome of the video generation to come back',
            async () =>
              (await historyOf(tree, session)).filter(
                entry =>
                  entry.kind === 'message.system_reminder' &&
                  textsOf(entry).some(text => text.includes('done Models generate')),
              ),
            found => found.length > 0,
          )
          expect(video.submissions).toHaveLength(1)
          expect(JSON.parse(video.submissions[0] ?? '{}')).toEqual({
            model: MODEL,
            prompt: PROMPT,
            duration: 4,
            resolution: '720p',
          })
          const [receipt] = answersOf(textsOf(reminders).join('\n'), 'generate')
          expect(receipt).toEqual({
            model: MODEL,
            products: [
              {
                kind: 'file',
                ref: {
                  storage: expect.any(String),
                  key: expect.any(String),
                  mediaType: 'video/mp4',
                  bytes: String(VIDEO.byteLength),
                  digest: digestOf(VIDEO),
                },
                facts: { kind: 'file' },
              },
            ],
            usage: [],
            cost: [
              {
                state: 'known',
                lexeme: String(COST),
                unit: 'openrouter-credit',
                source: 'billable',
              },
            ],
          })
          const blocks = reminders.flatMap(entry => {
            const message = (entry.payload as { message?: { blocks?: unknown[] } }).message
            return message?.blocks ?? []
          })
          const files = blocks.filter(
            (block): block is Record<string, unknown> =>
              typeof block === 'object' &&
              block !== null &&
              (block as { kind?: string }).kind === 'file',
          )
          expect(files).toHaveLength(1)
          held = files[0]?.['ref'] as Record<string, string>
          const history = JSON.stringify(await historyOf(tree, session))
          expect(history).not.toContain(Buffer.from(VIDEO).toString('base64').slice(0, 24))
          expect(history).not.toContain(`/api/v1/videos/${JOB}`)
        },
      ])
      expect(exitCodes).toEqual([0, 0])
      expect(held['mediaType']).toBe('video/mp4')
    },
  )
})
