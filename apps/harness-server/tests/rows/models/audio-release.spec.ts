// @module-tag slow
// Audio generations on the release tree: a sentence read through the speech interface, whose answer is
// itself the wav, and a piece of music through the fal queue, whose answer names the mp3 to download.
// Both come out as voice blocks, and the receipt tells the agent what it made.
import { describe, expect, it } from 'vitest'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTree, pollUntil, textsOf } from '../../support/release-tree.ts'
import { digestOf } from '../media-access/support.ts'
import { answersOf, turnOnFor } from './support.ts'

const SPEECH_MODEL = 'google/gemini-3.8-flash-tts'
const SPEECH_TEXT = 'audio-release-text: the kettle is on'
const SPEECH = '/api/v1/chat/completions'
const GENERATION = '/api/v1/generation'
const REQUEST = 'gen-tts-release-1'

const MUSIC_MODEL = 'fal-ai/minimax-music/v2.6'
const MUSIC_PROMPT = 'audio-release-music: a slow waltz for a winter evening'
const MUSIC = `/api/v1/chat/completions/${MUSIC_MODEL}`
const MUSIC_JOB = 'fal-music-release-1'
const MUSIC_STATUS = '/fal-music/status'
const MUSIC_RESULT = '/fal-music/result'
const MUSIC_CONTENT = '/fal-music/output.mp3'

// A PCM WAV of eight 8-bit samples at 8 kHz: a millisecond of sound.
const WAV = ((): Uint8Array => {
  const bytes = new Uint8Array(52)
  const view = new DataView(bytes.buffer)
  const tag = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at)
  tag(0, 'RIFF')
  view.setUint32(4, 44, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 8000, true)
  view.setUint32(28, 8000, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  tag(36, 'data')
  view.setUint32(40, 8, true)
  return bytes
})()

// An MPEG-1 Layer III frame at 128 kbit/s and 44.1 kHz: sixteen thousand bytes of it are a second.
const MP3 = ((): Uint8Array => {
  const bytes = new Uint8Array(16_004)
  bytes.set([0xff, 0xfb, 0x90, 0x64])
  return bytes
})()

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

/** The speech interface: the answer itself is the wav, with the identity its cost is asked back by. */
function speaking() {
  const submissions: unknown[] = []
  const lookups: string[] = []
  const script: GatewayScript = request => {
    // The speech interface is addressed as routed: the body tells the call from the model's turns.
    if (request.path === SPEECH && typeof request.posted?.['input'] === 'string') {
      submissions.push(request.posted)
      return {
        status: 200,
        contentType: 'audio/wav',
        body: Buffer.from(WAV) as unknown as string,
        headers: { 'x-generation-id': REQUEST },
      }
    }
    if (request.method === 'GET' && request.path === GENERATION) {
      lookups.push(request.path)
      return json({ data: { total_cost: 0.0004, provider_name: 'openai' } })
    }
    return plannedFollowing(request)
  }
  return { script, submissions, lookups }
}

/** The fal queue of a music request: a submission, a completed job, and the mp3 it names with its units. */
function composing() {
  const submissions: unknown[] = []
  const script: GatewayScript = request => {
    if (request.path === MUSIC) {
      submissions.push(request.posted)
      return json({
        status: 'IN_QUEUE',
        request_id: MUSIC_JOB,
        response_url: `${request.origin}${MUSIC_RESULT}`,
        status_url: `${request.origin}${MUSIC_STATUS}`,
        logs: null,
        metrics: {},
        queue_position: 1,
      })
    }
    if (request.path === MUSIC_STATUS) return json({ status: 'COMPLETED' })
    if (request.path === MUSIC_RESULT)
      return json(
        {
          audio: {
            url: `${request.origin}${MUSIC_CONTENT}`,
            content_type: 'audio/mpeg',
            file_name: 'output.mp3',
            file_size: MP3.byteLength,
          },
        },
        200,
        { 'x-fal-billable-units': '1' },
      )
    if (request.path === MUSIC_CONTENT)
      return {
        status: 200,
        contentType: 'audio/mpeg',
        body: Buffer.from(MP3) as unknown as string,
      }
    return plannedFollowing(request)
  }
  return { script, submissions }
}

const blocksOf = (entries: readonly { payload: unknown }[], kind: string) =>
  entries
    .flatMap(entry => {
      const message = (entry.payload as { message?: { blocks?: unknown[] } }).message
      return message?.blocks ?? []
    })
    .filter(
      (block): block is Record<string, unknown> =>
        typeof block === 'object' && block !== null && (block as { kind?: string }).kind === kind,
    )

describe('audio generations on the release tree (C2, C3, C5)', () => {
  it(
    'reads the text through the speech interface, stores the answer as a voice block and asks what it cost',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const speech = speaking()
      let held: Record<string, string> = {}
      const exitCode = await onReleaseTree(
        {
          script: speech.script,
          permission: 'bypass-permissions',
          extraHistoryKinds: ['message.system_reminder'],
        },
        async tree => {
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
          const tenant = tenantOf(savedTenant(tree.home))
          await turnOnFor(tree, tenant, 'openrouter', SPEECH_MODEL)
          const sent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            plan([
              direct(
                'generate',
                {
                  model: SPEECH_MODEL,
                  parameters: { text: SPEECH_TEXT, voice: 'Kore' },
                },
                'read this sentence out loud',
              ),
            ]),
          ])
          expect(sent.status, sent.stderr).toBe(0)
          const reminders = await pollUntil(
            'the outcome of the speech generation to come back',
            async () =>
              (await historyOf(tree, session)).filter(
                entry =>
                  entry.kind === 'message.system_reminder' &&
                  textsOf(entry).some(text => text.includes('done Models generate')),
              ),
            found => found.length > 0,
          )
          expect(speech.submissions).toHaveLength(1)
          expect(speech.submissions[0]).toEqual({
            model: SPEECH_MODEL,
            input: SPEECH_TEXT,
            voice: 'Kore',
          })
          const [receipt] = answersOf(textsOf(reminders).join('\n'), 'generate')
          const { cost, ...told } = receipt as Readonly<Record<string, unknown>>
          expect(told).toEqual({
            model: SPEECH_MODEL,
            products: [
              {
                kind: 'voice',
                ref: {
                  storage: expect.any(String),
                  key: expect.any(String),
                  mediaType: 'audio/wav',
                  bytes: String(WAV.byteLength),
                  digest: digestOf(WAV),
                },
                facts: {
                  kind: 'voice',
                  durationMs: 1,
                  sampleRate: 8000,
                  channels: 1,
                },
              },
            ],
            usage: expect.arrayContaining([
              { name: 'input', state: 'unknown', unit: 'token' },
              { name: 'output', state: 'unknown', unit: 'token' },
            ]),
          })
          // The answer reports no cost: unknown, never zero, unless the lookup the route states found it first.
          const about = { source: 'billable', unit: 'openrouter-credit' }
          expect([
            [{ ...about, state: 'unknown' }],
            [{ ...about, state: 'known', lexeme: '0.0004' }],
          ]).toContainEqual(cost)
          // The gateway hands a script the path alone: that the lookup came is what it can tell.
          const asked = await pollUntil(
            'the cost of the speech to be asked after the fact',
            () => speech.lookups,
            found => found.length > 0,
          )
          expect(asked).toEqual([GENERATION])
          const voices = blocksOf(reminders, 'voice')
          expect(voices).toHaveLength(1)
          held = voices[0]?.['ref'] as Record<string, string>
          const history = JSON.stringify(await historyOf(tree, session))
          expect(history).not.toContain(Buffer.from(WAV).toString('base64').slice(0, 24))
          expect(history).not.toContain(REQUEST)
        },
      )
      expect(exitCode).toBe(0)
      expect(held['mediaType']).toBe('audio/wav')
    },
  )

  it(
    'composes music through the fal queue, stores the mp3 and reports the units it billed',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const music = composing()
      let held: Record<string, string> = {}
      const exitCode = await onReleaseTree(
        {
          script: music.script,
          permission: 'bypass-permissions',
          extraHistoryKinds: ['message.system_reminder'],
        },
        async tree => {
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
          const tenant = tenantOf(savedTenant(tree.home))
          await turnOnFor(tree, tenant, 'fal', MUSIC_MODEL)
          const sent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            plan([
              direct(
                'generate',
                { model: MUSIC_MODEL, parameters: { prompt: MUSIC_PROMPT } },
                'write a piece of music',
              ),
            ]),
          ])
          expect(sent.status, sent.stderr).toBe(0)
          const reminders = await pollUntil(
            'the outcome of the music generation to come back',
            async () =>
              (await historyOf(tree, session)).filter(
                entry =>
                  entry.kind === 'message.system_reminder' &&
                  textsOf(entry).some(text => text.includes('done Models generate')),
              ),
            found => found.length > 0,
          )
          expect(music.submissions).toHaveLength(1)
          expect(music.submissions[0]).toEqual({
            is_instrumental: true,
            prompt: MUSIC_PROMPT,
          })
          const [receipt] = answersOf(textsOf(reminders).join('\n'), 'generate')
          expect(receipt).toEqual({
            model: MUSIC_MODEL,
            products: [
              {
                kind: 'voice',
                ref: {
                  storage: expect.any(String),
                  key: expect.any(String),
                  mediaType: 'audio/mpeg',
                  bytes: String(MP3.byteLength),
                  digest: digestOf(MP3),
                },
                facts: {
                  kind: 'voice',
                  durationMs: 1000,
                  sampleRate: 44_100,
                  channels: 2,
                },
              },
            ],
            usage: [{ name: 'billable', state: 'known', lexeme: '1', unit: 'tracks' }],
            cost: [{ state: 'unknown', unit: 'usd', source: 'billable' }],
          })
          const voices = blocksOf(reminders, 'voice')
          expect(voices).toHaveLength(1)
          held = voices[0]?.['ref'] as Record<string, string>
          const history = JSON.stringify(await historyOf(tree, session))
          expect(history).not.toContain(Buffer.from(MP3).toString('base64').slice(0, 24))
          expect(history).not.toContain('/fal-music/')
        },
      )
      expect(exitCode).toBe(0)
      expect(held['mediaType']).toBe('audio/mpeg')
    },
  )
})
