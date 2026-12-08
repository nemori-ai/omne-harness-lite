// @module-tag slow
// A person's photo on the release tree: the agent reads its content reference beside the image and
// hands that reference to Seedream to edit and to Seedance as the first frame. Each upstream request
// carries the photo's own bytes as a data address, in the field and shape the record writes.
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-calls.ts'
import { historyOf, onReleaseTree, pollUntil, textsOf } from '../../support/release-tree.ts'
import { digestOf, mediaClientOf, noisePng } from '../media-access/support.ts'
import { picture, send, uploaded, words } from '../media-intake/support.ts'
import { answersOf } from './support.ts'

const SEES = 'openai/gpt-6.2-sol'
const SEEDREAM = 'bytedance-seed/seedream-5-5'
const SEEDANCE = 'bytedance/seedance-2.5'
const PHOTO = noisePng(12, 9)
const DATA = `data:image/png;base64,${Buffer.from(PHOTO).toString('base64')}`
const EDITED = noisePng(6, 4)
const VIDEO = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypisom'), 1, 2])
const JOB = 'gen-frame-release-1'
const POLL = `/api/v1/videos/${JOB}`
const CONTENT = `${POLL}/content`
// The scripted model knows the photo only from what it reads: this stands where the line names it.
const FROM_THE_LINE = 'REFERENCE-AS-THE-LINE-NAMES-IT'
const LINE = /Content reference of the image above: (\{[^}]*\})/u

const json = (body: unknown, status = 200): GatewayAnswer => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

const generate = (model: string, parameters: Record<string, unknown>, intent: string) =>
  ({
    tool: 'Models',
    command: 'generate',
    params: { model, parameters },
    intent,
  }) satisfies PlannedCall

/** The JSON object a request carries; a follow of a job is a GET with no body. */
function bodyOf(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The upstream of both models and the planned chat model, keeping what each was sent. */
function upstream() {
  const edits: string[] = []
  const videos: string[] = []
  const chats: string[] = []
  const script: GatewayScript = request => {
    const body = bodyOf(request.rawBody)
    if (body['model'] === SEEDREAM && !('messages' in body)) {
      edits.push(request.rawBody)
      const usage = { prompt_tokens: 16, completion_tokens: 4096, total_tokens: 4112, cost: 0.028 }
      const image = { b64_json: Buffer.from(EDITED).toString('base64'), media_type: 'image/png' }
      return json({ data: [image], usage })
    }
    if (body['model'] === SEEDANCE && !('messages' in body)) {
      videos.push(request.rawBody)
      return json({ id: JOB, polling_url: `${request.origin}${POLL}`, status: 'pending' }, 202)
    }
    if (request.path === POLL)
      return json({
        status: 'completed',
        unsigned_urls: [`${request.origin}${CONTENT}?index=0`],
        usage: { cost: 0.41516, is_byok: false },
      })
    if (request.path === CONTENT)
      return {
        status: 200,
        contentType: 'video/mp4',
        body: Buffer.from(VIDEO) as unknown as string,
      }
    chats.push(request.body)
    const named = LINE.exec(request.body)?.[1]
    const read =
      named === undefined ? request.body : request.body.replaceAll(`\\"${FROM_THE_LINE}\\"`, named)
    return plannedFollowing({ ...request, body: read })
  }
  return { script, edits, videos, chats }
}

describe('generation from a photo of the conversation on the release tree (C6, C8)', () => {
  it(
    'gives the agent the reference of the photo, and sends the photo itself to the edit and as the first frame',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const up = upstream()
      const options = {
        script: up.script,
        model: SEES,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      }
      const exitCode = await onReleaseTree(options, async tree => {
        const own = mediaClientOf(tree.port, tree.home)
        const ref = await uploaded(own.client, own.tenant, 'image-inputs-photo', PHOTO)
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const asked = plan(
          [generate(SEEDREAM, { prompt: 'make the sea bluer', images: [FROM_THE_LINE] }, 'edit')],
          [
            generate(
              SEEDANCE,
              { prompt: 'waves roll in', durationSeconds: '4', firstFrame: FROM_THE_LINE },
              'animate',
            ),
          ],
        )
        const sent = await send(tree, session, 'image-inputs-1', [
          words('blk_asked', asked),
          picture('blk_photo', ref),
        ])
        expect(sent.outcome, JSON.stringify(sent)).toBe('succeeded')
        const reminders = await pollUntil(
          'the outcomes of both generations to come back',
          async () =>
            (await historyOf(tree, session)).filter(
              entry =>
                entry.kind === 'message.system_reminder' &&
                textsOf(entry).some(text => text.includes('done Models generate')),
            ),
          found => found.length >= 2,
        )

        // C8: the model read the photo's reference beside it, its five fields in their order.
        const { storage, key, mediaType, bytes, digest } = ref
        const line = `Content reference of the image above: ${JSON.stringify({ storage, key, mediaType, bytes, digest })}`
        expect(up.chats[0]).toContain(JSON.stringify(line).slice(1, -1))

        // C6: each upstream got the photo's own bytes in the field its record writes, the edit read whole.
        expect(up.edits.map(raw => JSON.parse(raw) as unknown)).toEqual([
          {
            model: SEEDREAM,
            prompt: 'make the sea bluer',
            input_references: [{ type: 'image_url', image_url: { url: DATA } }],
          },
        ])
        expect(up.videos.map(raw => JSON.parse(raw) as unknown)).toEqual([
          {
            model: SEEDANCE,
            prompt: 'waves roll in',
            duration: 4,
            frame_images: [
              { type: 'image_url', image_url: { url: DATA }, frame_type: 'first_frame' },
            ],
          },
        ])

        const receipts = answersOf(textsOf(reminders).join('\n'), 'generate')
        const product = (kind: string, bytesOf: Uint8Array, type: string) => ({
          kind,
          ref: {
            storage: expect.any(String),
            key: expect.any(String),
            mediaType: type,
            bytes: String(bytesOf.byteLength),
            digest: digestOf(bytesOf),
          },
          facts: expect.objectContaining({ kind }),
        })
        expect(receipts).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              model: SEEDREAM,
              products: [product('image', EDITED, 'image/png')],
            }),
            expect.objectContaining({
              model: SEEDANCE,
              products: [product('file', VIDEO, 'video/mp4')],
            }),
          ]),
        )
      })
      expect(exitCode).toBe(0)
    },
  )
})
