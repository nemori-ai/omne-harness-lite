// @module-tag slow
// Editing a video on the release tree through fal: the clip goes first to fal's store, the submission
// names the address the store gave, and the edited video comes back into the conversation. The
// address lives in that one send: it is written nowhere the state directory keeps.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTree, pollUntil, textsOf } from '../../support/release-tree.ts'
import { filesUnder, storedTexts } from '../../support/stored-texts.ts'
import { digestOf, mediaClientOf } from '../media-access/support.ts'
import { send, uploaded, words } from '../media-intake/support.ts'
import { answersOf, turnOnFor } from './support.ts'

const HEARS = 'openai/gpt-6.3-astra'
const EDITOR = 'alibaba/happy-wan/edit-video'
// Bytes that read the same in UTF-8 as they went out, so the PUT arrives as the clip it was.
const CLIP = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypisom'), 1, 2, 3])
const VIDEO = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypisom'), 4, 5, 6])
const JOB = 'fal-edit-release-1'
const STATUS = '/fal-job/status'
const RESULT = '/fal-job/result'
const PRODUCT = '/fal-job/edited.mp4'
const STORE = '/storage/upload/initiate'
const PUT = '/storage/put/1'
const FILE = 'https://v3b.fal.media/files/edited-release-clip.mp4'
const SUBMISSION = `/api/v1/chat/completions/${EDITOR}`
const STORE_TOKEN = 'v3b.fal.media/files/edited-release-clip'

const json = (body: unknown, status = 200): GatewayAnswer => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

function upstream() {
  const puts: string[] = []
  const submissions: unknown[] = []
  const script: GatewayScript = request => {
    if (request.path === STORE)
      return json({
        upload_url: `${request.origin}${PUT}?signed=1`,
        file_url: FILE,
        request_id: 'upload-1',
      })
    if (request.path === PUT) {
      puts.push(request.rawBody)
      return { status: 200, contentType: 'text/plain', body: 'ok' }
    }
    if (request.path === SUBMISSION) {
      submissions.push(request.posted)
      return json({
        status: 'IN_QUEUE',
        request_id: JOB,
        status_url: `${request.origin}${STATUS}`,
        response_url: `${request.origin}${RESULT}`,
      })
    }
    if (request.path === STATUS) return json({ status: 'COMPLETED' })
    if (request.path === RESULT)
      return json({
        video: {
          url: `${request.origin}${PRODUCT}`,
          content_type: 'video/mp4',
          file_size: VIDEO.byteLength,
        },
      })
    if (request.path === PRODUCT)
      return {
        status: 200,
        contentType: 'video/mp4',
        body: Buffer.from(VIDEO) as unknown as string,
      }
    return plannedFollowing(request)
  }
  return { script, puts, submissions }
}

describe('editing a video through the fal store on the release tree (C3, C7, C8)', () => {
  it(
    'uploads the clip first, submits the address it gave, and leaves the address in no file the state keeps',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const up = upstream()
      const exitCode = await onReleaseTree(
        {
          script: up.script,
          model: HEARS,
          permission: 'bypass-permissions',
          extraHistoryKinds: ['message.system_reminder'],
          unacknowledgedResults: 2,
        },
        async tree => {
          await turnOnFor(tree, tenantOf(savedTenant(tree.home)), 'fal', EDITOR)
          const own = mediaClientOf(tree.port, tree.home)
          const clip = await uploaded(own.client, own.tenant, 'edit-clip', CLIP, 'video/mp4')
          const created = await tree.cli([
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          ])
          expect(created.status, created.stderr).toBe(0)
          const session = String(
            (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
          )
          const call: PlannedCall = {
            tool: 'Models',
            arguments: {
              command: 'generate',
              params: {
                model: EDITOR,
                parameters: { sourceVideo: clip, prompt: 'make the sky blue', resolution: '480p' },
              },
              intent: 'edit the clip',
            },
          }
          const sent = await send(tree, session, 'fal-edit-1', [words('blk_asked', plan([call]))])
          expect(sent.outcome, JSON.stringify(sent)).toBe('succeeded')
          const reminders = await pollUntil(
            'the outcome of the edit to come back',
            async () =>
              (await historyOf(tree, session)).filter(
                entry =>
                  entry.kind === 'message.system_reminder' &&
                  textsOf(entry).some(text => text.includes('done Models generate')),
              ),
            found => found.length >= 1,
          )

          // The request that asks for the store's address carries the key; the PUT of the bytes does not.
          const calls = tree.modelAuthorizations()
          expect(calls.length).toBeGreaterThanOrEqual(5)
          expect(up.puts).toEqual(['\u0000\u0000\u0000\u0018ftypisom\u0001\u0002\u0003'])
          expect(up.submissions).toEqual([
            {
              video_url: FILE,
              prompt: 'make the sky blue',
              resolution: '480p',
            },
          ])
          expect(answersOf(textsOf(reminders).join('\n'), 'generate')).toEqual([
            expect.objectContaining({
              model: EDITOR,
              products: [
                {
                  kind: 'file',
                  ref: expect.objectContaining({
                    mediaType: 'video/mp4',
                    bytes: String(VIDEO.byteLength),
                    digest: digestOf(VIDEO),
                  }),
                  facts: expect.objectContaining({ kind: 'file' }),
                },
              ],
            }),
          ])
          // The address is in that one send alone: nowhere in the state directory under any spelling.
          // The scan reads what the storage keeps, unpacked: the prompt of the same call is there.
          const stored = storedTexts(tree.storageRoot)
          expect(stored.some(text => text.includes('make the sky blue'))).toBe(true)
          expect(stored.filter(text => text.includes(STORE_TOKEN))).toEqual([])
          const raw = [tree.home, tree.storageRoot].flatMap(root => filesUnder(root, () => true))
          expect(raw.filter(path => readFileSync(path).includes(STORE_TOKEN))).toEqual([])
          expect(tree.serverOutput().join('\n')).not.toContain(STORE_TOKEN)
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
