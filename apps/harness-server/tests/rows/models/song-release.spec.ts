// @module-tag slow
// A song with lyrics on the release tree: one chat message to Lyria 4 over the completions-media interface,
// the prompt and the lyrics each a part of it, and the sound of the stream comes back as one voice block with
// the cost the last part gave. The words the model says about its song are not taken.
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, onReleaseTree, pollUntil, textsOf } from '../../support/release-tree.ts'
import { digestOf } from '../media-access/support.ts'
import { answersOf, turnOnFor } from './support.ts'

const MODEL = 'google/lyria-4'
const PROMPT = 'song-release-prompt: a cheerful acoustic folk song, about 45 seconds'
const LYRICS = 'Morning light on the river\nWe walk slowly by the shore'
// An MPEG-1 Layer III frame at 128 kbit/s and 44.1 kHz: sixteen thousand bytes of it are a second.
const MP3 = ((): Uint8Array => {
  const bytes = new Uint8Array(16_004)
  bytes.set([0xff, 0xfb, 0x90, 0x64])
  return bytes
})()
const TITLE = 'song-release-words: # Morning Light'

/** The stream of probe L2 in its shape: the words about the song, then the song, then the cost. */
function stream(): string {
  const part = (delta: Readonly<Record<string, unknown>>, more: Record<string, unknown> = {}) =>
    `data: ${JSON.stringify({
      id: 'gen-song-release-1',
      object: 'chat.completion.chunk',
      model: MODEL,
      choices: [{ index: 0, delta: { role: 'assistant', content: '', ...delta } }],
      ...more,
    })}\n\n`
  return [
    ': OPENROUTER PROCESSING\n\n',
    part({ content: TITLE }),
    part({ reasoning_details: [{ type: 'reasoning.encrypted', data: 'opaque' }] }),
    part({ audio: { data: Buffer.from(MP3).toString('base64') } }),
    part({}, { usage: { prompt_tokens: 17, completion_tokens: 332, cost: 0.1 } }),
    'data: [DONE]\n\n',
  ].join('')
}

function upstream() {
  const songs: string[] = []
  const script: GatewayScript = request => {
    if (request.asked.model === MODEL) {
      songs.push(request.rawBody)
      return { status: 200, contentType: 'text/event-stream', body: stream() }
    }
    return plannedFollowing(request)
  }
  return { script, songs }
}

describe('a song with lyrics on the release tree (C5, C7)', () => {
  it(
    'asks Lyria 4 in one message of the prompt and the lyrics, and keeps the song and its cost, not its words',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const up = upstream()
      const exitCode = await onReleaseTree(
        {
          script: up.script,
          permission: 'bypass-permissions',
          extraHistoryKinds: ['message.system_reminder'],
          // At 74b2b7d7f2 the tenant share of one is still taken by the chat call when the generation is admitted.
          unacknowledgedResults: 2,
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
          await turnOnFor(tree, tenantOf(savedTenant(tree.home)), 'openrouter', MODEL)
          const sent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            plan([
              {
                tool: 'Models',
                arguments: {
                  command: 'generate',
                  params: { model: MODEL, parameters: { prompt: PROMPT, lyrics: LYRICS } },
                  intent: 'write the song',
                },
              },
            ]),
          ])
          expect(sent.status, sent.stderr).toBe(0)
          const reminders = await pollUntil(
            'the outcome of the song to come back',
            async () =>
              (await historyOf(tree, session)).filter(
                entry =>
                  entry.kind === 'message.system_reminder' &&
                  textsOf(entry).some(text => text.includes('done Models generate')),
              ),
            found => found.length > 0,
          )
          expect(up.songs.map(raw => JSON.parse(raw) as unknown)).toEqual([
            {
              model: MODEL,
              modalities: ['text', 'audio'],
              stream: true,
              messages: [{ role: 'user', content: `${PROMPT}\n\nLyrics:\n${LYRICS}` }],
            },
          ])
          const [receipt] = answersOf(textsOf(reminders).join('\n'), 'generate')
          expect(receipt).toEqual({
            model: MODEL,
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
                facts: { kind: 'voice', durationMs: 1000, sampleRate: 44_100, channels: 2 },
              },
            ],
            usage: [
              { name: 'input', state: 'known', lexeme: '17', unit: 'token' },
              { name: 'output', state: 'known', lexeme: '332', unit: 'token' },
            ],
            cost: [
              { state: 'known', lexeme: '0.1', unit: 'openrouter-credit', source: 'billable' },
            ],
          })
          const history = JSON.stringify(await historyOf(tree, session))
          expect(history).not.toContain('song-release-words')
          expect(history).not.toContain(Buffer.from(MP3).toString('base64').slice(0, 24))
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
