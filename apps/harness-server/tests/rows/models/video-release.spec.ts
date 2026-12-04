// @module-tag slow
// A video generation on the release tree: one submission to the videos interface, one follow at the
// address it named, one video stored from the answer's own addresses, and the cost that answer gave.
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-calls.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTreeRuns, pollUntil, textsOf } from '../../support/release-tree.ts'
import { digestOf } from '../media-access/support.ts'
import { answersOf, turnOnFor } from './support.ts'

const MODEL = 'google/veo-3.1-lite'
const PROMPT = 'video-release-prompt: a paper boat drifting on a calm lake at sunset'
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
const JOB = 'gen-vid-release-1'
const POLL = `/api/v1/videos/${JOB}`
const CONTENT_PATH = `${POLL}/content`
const CONTENT = `${CONTENT_PATH}?index=0`
const SUBMISSION = `/api/v1/chat/completions/${MODEL}`
const COST = 0.12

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

/** The videos interface of a scripted gateway: one submission, then an answer that names the video. */
function videos() {
  const submissions: string[] = []
  const script: GatewayScript = request => {
    if (request.path === SUBMISSION) {
      submissions.push(request.rawBody)
      return json({ id: JOB, polling_url: `${request.origin}${POLL}`, status: 'pending' }, 202)
    }
    if (request.path === POLL)
      return json({
        status: 'completed',
        unsigned_urls: [`${request.origin}${CONTENT}`],
        urls: [`${request.origin}/api/v1/videos/media/token`],
        usage: { cost: COST, is_byok: false },
      })
    if (request.path === CONTENT_PATH)
      return {
        status: 200,
        contentType: 'video/mp4',
        body: Buffer.from(VIDEO) as unknown as string,
      }
    return plannedFollowing(request)
  }
  return { script, submissions }
}

describe('a video generation on the release tree (C3, C4)', () => {
  it(
    'submits once, follows the job at its own address, stores one video and reports the cost it gave',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const video = videos()
      let session = ''
      let held: Record<string, string> = {}
      const exitCodes = await onReleaseTreeRuns(
        {
          script: video.script,
          permission: 'bypass-permissions',
          extraHistoryKinds: ['message.system_reminder'],
        },
        [
          async tree => {
            const created = await tree.cli(['create-session', '--definition', 'coding'])
            expect(created.status, created.stderr).toBe(0)
            session = String(
              (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
            )
            const tenant = tenantOf(savedTenant(tree.home))
            await turnOnFor(tree, tenant, 'openrouter', MODEL)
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
                    parameters: {
                      prompt: PROMPT,
                      durationSeconds: '4',
                      resolution: '720p',
                      audio: false,
                    },
                  },
                  'make a short video',
                ),
              ]),
            ])
            expect(sent.status, sent.stderr).toBe(0)
            const deadline = Date.now() + 150_000
            while (Date.now() < deadline && video.submissions.length === 0)
              await new Promise(done => setTimeout(done, 200))
            if (video.submissions.length === 0)
              throw new Error(
                `no submission; hits=${JSON.stringify(video.hits)}; sent=${sent.stdout}`,
              )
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
              generate_audio: false,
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
        ],
      )
      expect(exitCodes).toEqual([0])
      expect(held['mediaType']).toBe('video/mp4')
    },
  )
})
