// @module-tag slow
// A photo and a recording of the conversation on the release tree: the agent reads the reference of
// each beside it and hands both to HeyGen Avatar 6 Turbo. The upstream request carries the photo's and
// the recording's own bytes as data addresses, each in the entry its record writes, and the talking
// video comes back into the conversation.
import { createScriptedEngine } from '@omne-harness/media-contract/testing'
import { mediaEnginesKey } from '@omne-harness/media-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-calls.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { digestOf, mediaClientOf, noisePng } from '../media-access/support.ts'
import { picture, send, treeOf, uploaded, words } from '../media-intake/support.ts'
import { answersOf, turnOnFor } from './support.ts'

const HEARS = 'openai/gpt-6.3-astra'
const AVATAR = 'heygen/heygen-avatar-6-turbo'
const PHOTO = noisePng(12, 9)
// An MPEG-1 Layer III frame at 128 kbit/s and 44.1 kHz: sixteen thousand bytes of it are a second.
const RECORDING = ((): Uint8Array => {
  const bytes = new Uint8Array(16_004)
  bytes.set([0xff, 0xfb, 0x90, 0x64])
  return bytes
})()
const data = (type: string, bytes: Uint8Array) =>
  `data:${type};base64,${Buffer.from(bytes).toString('base64')}`
const VIDEO = new Uint8Array([0, 0, 0, 0x18, ...new TextEncoder().encode('ftypisom'), 1, 2])
const JOB = 'gen-avatar-release-1'
const POLL = `/api/v1/videos/${JOB}`
const CONTENT = `${POLL}/content`
// The scripted model knows each medium only from what it reads: these stand where the lines name them.
const THE_PHOTO = 'PHOTO-AS-THE-LINE-NAMES-IT'
const THE_RECORDING = 'RECORDING-AS-THE-LINE-NAMES-IT'
const LINES = {
  [THE_PHOTO]: /Content reference of the image above: (\{[^}]*\})/u,
  [THE_RECORDING]: /Content reference of the voice recording above: (\{[^}]*\})/u,
}

const json = (body: unknown, status = 200): GatewayAnswer => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

function bodyOf(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The tenant's own voice converter on a scripted engine, so a recording is ready to send. */
async function transcribedHere(tree: ReleaseTree) {
  const engines = tree.scope.get(mediaEnginesKey)
  if (engines === undefined) throw new Error('no engines in the tree')
  const said = async () => ({ kind: 'converted' as const, text: 'say hello', derived: [] })
  engines.register(
    createScriptedEngine(said, { name: 'voice.fixture', accepts: ['audio/*'] }).engine,
  )
  const made = await tree.clients.assets['create-asset']({
    tenant: tenantOf(savedTenant(tree.home)),
    operation: 'define-voice',
    category: 'converter',
    name: 'voice',
    body: treeOf({
      kind: 'voice',
      engine: 'voice.fixture',
      parameters: {},
      egress: { kind: 'in-process' },
    }),
  })
  if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
}

function upstream() {
  const avatars: string[] = []
  const chats: string[] = []
  const script: GatewayScript = request => {
    const body = bodyOf(request.rawBody)
    if (body['model'] === AVATAR) {
      avatars.push(request.rawBody)
      return json({ id: JOB, polling_url: `${request.origin}${POLL}`, status: 'pending' }, 202)
    }
    if (request.path === POLL)
      return json({
        status: 'completed',
        unsigned_urls: [`${request.origin}${CONTENT}?index=0`],
        usage: { cost: 0.388, is_byok: false },
      })
    if (request.path === CONTENT)
      return {
        status: 200,
        contentType: 'video/mp4',
        body: Buffer.from(VIDEO) as unknown as string,
      }
    chats.push(request.body)
    let read = request.body
    for (const [stand, line] of Object.entries(LINES)) {
      const named = line.exec(request.body)?.[1]
      if (named !== undefined) read = read.replaceAll(`\\"${stand}\\"`, named)
    }
    return plannedFollowing({ ...request, body: read })
  }
  return { script, avatars, chats }
}

describe('a talking video from a photo and a recording of the conversation on the release tree (C7)', () => {
  it(
    'hands the photo and the recording to the avatar model as their own bytes, and brings the video back',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const up = upstream()
      const options = {
        script: up.script,
        model: HEARS,
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
        // At 74b2b7d7f2 the tenant share of one is still taken by the chat call when the generation is admitted.
        unacknowledgedResults: 2,
      }
      const exitCode = await onReleaseTree(options, async tree => {
        await turnOnFor(tree, tenantOf(savedTenant(tree.home)), 'openrouter', AVATAR)
        const own = mediaClientOf(tree.port, tree.home)
        const photo = await uploaded(own.client, own.tenant, 'avatar-photo', PHOTO)
        const recording = await uploaded(
          own.client,
          own.tenant,
          'avatar-recording',
          RECORDING,
          'audio/mpeg',
        )
        await transcribedHere(tree)
        const prepared = await own.client['prepare-media']({ tenant: own.tenant, ref: recording })
        expect(prepared).toMatchObject({
          outcome: 'succeeded',
          body: { preprocess: { kind: 'done' } },
        })
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const call: PlannedCall = {
          tool: 'Models',
          command: 'generate',
          params: { model: AVATAR, parameters: { images: THE_PHOTO, audios: THE_RECORDING } },
          intent: 'make her say it',
        }
        const sent = await send(tree, session, 'avatar-inputs-1', [
          words('blk_asked', plan([call])),
          picture('blk_photo', photo),
          { ...picture('blk_recording', recording), kind: 'voice' },
        ])
        expect(sent.outcome, JSON.stringify(sent)).toBe('succeeded')
        const reminders = await pollUntil(
          'the outcome of the avatar generation to come back',
          async () =>
            (await historyOf(tree, session)).filter(
              entry =>
                entry.kind === 'message.system_reminder' &&
                textsOf(entry).some(text => text.includes('done Models generate')),
            ),
          found => found.length >= 1,
        )

        expect(up.avatars.map(raw => JSON.parse(raw) as unknown)).toEqual([
          {
            model: AVATAR,
            input_references: [
              { type: 'audio_url', audio_url: { url: data('audio/mpeg', RECORDING) } },
              // The record takes JPEG alone: media hands over a JPEG version of the PNG photo.
              {
                type: 'image_url',
                image_url: { url: expect.stringMatching(/^data:image\/jpeg;base64,/u) },
              },
            ],
          },
        ])
        expect(answersOf(textsOf(reminders).join('\n'), 'generate')).toEqual([
          expect.objectContaining({
            model: AVATAR,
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
                facts: expect.objectContaining({ kind: 'file' }),
              },
            ],
          }),
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})
