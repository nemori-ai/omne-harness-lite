import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiLiveBinding } from '@omne-harness/pi-ai-transport'
import {
  defineLiveFamily,
  officialLiveProfilesOf,
  type LiveRecord,
} from '@omne-harness/pi-ai-transport/family-kit'

export const OPENAI_LIVE_OWNER = '@omne-harness/pi-ai-openai/live'

/** The live models OpenAI serves itself, on its live sessions interface. */
export const OPENAI_LIVE_RECORDS: readonly LiveRecord[] = [
  {
    name: 'gpt-live-1.1',
    revision: '5',
    route: { provider: 'openai', model: 'gpt-live-1.1' },
    status: 'current',
    live: {
      media: [
        {
          via: 'link',
          evidence:
            'measured 2026-11-26 in four sessions over a socket: raw 16-bit PCM at 24 kHz went up as appended audio and the spoken answer came back as audio deltas; see the evidence of the profile.',
        },
        {
          via: 'direct',
          evidence:
            'measured 2026-12-07 (probe 00, c1 to c9, records c1.jsonl to c9.jsonl): a headless Chromium page made a WebRTC offer, one POST to the live sessions interface with the offer answered 201 with the session id and the answer, and the page connected in 9 calls of 9; offer to answer 0.21 to 0.82 s, to the first inbound audio packet 0.37 to 1.00 s. The side channel, a socket attached to the session by its id with the key, replayed session.started and then carried the transcripts, the usage, session.closed and the answers to its own appends (c1), each event under the same event_id as on the device, and echoes of the audio both ways without one. With client.data_channel.allowed_client_events and allowed_server_events empty, every command the page sent, session.close too, was answered on the page only by error event_not_allowed, and the page got no other event but one info (c2). After the page closed its connection the side channel got session.closed with the final usage in 0.06 to 0.66 s (c1 to c9), reason connection_lost or remote_hangup. A killed browser or a lost network was not measured.',
        },
      ],
      asks: {
        decisionsModel: 'gpt-6-luna',
        decisionsEndpoint: 'decisions-v1',
        evidence:
          'measured 2026-12-08 (probe 503, calls E to I over a socket and one call direct, records r1.jsonl to r11.jsonl, *.events.json and probe 00 t503.jsonl): session.start with triggers, each of type decisions on session.input_transcript.delta or session.output_transcript.delta with predicate questions of a name and instructions, opened the session beside delegation client; any other field of a trigger answered 400. Each delta of the side asked was answered about 0.1 s later by a decision.event naming the delta by source_event_id with a probability per question, two answers now and then in reverse order, and on the side channel of a direct call too. Half a sentence went to 0.5 and the whole sentence to 0 (G); goodbye went to 1 on its last delta (E, H, the direct call); the model saying goodbye went to 1 on its last delta (H) and a model promising work stayed at 0.13 or under (I). How the decisions are charged is not measured.',
      },
      voices: ['marin'],
      audioFormats: ['pcm16'],
      maxSessionSeconds: null,
      limits: {
        instructionsTokens: {
          max: '16384',
          evidence:
            'The OpenAI guide Live conversations, read 2026-12-07: instructions "up to 16,384 tokens"; the API reference of session.start states no limit. Read, not measured on the real model.',
        },
        historyMessages: {
          max: '128',
          evidence:
            'measured 2026-12-07 (probe 00, c9 and c10): session.start with three input messages, developer, user and assistant, opened the session and the model said the name the developer message gave; with 129 it answered 400 array_above_max_length, "Expected an array with maximum length 128".',
        },
        historyTokens: {
          max: '8192',
          evidence:
            'measured 2026-12-07 (probe 00, c11): session.start with three input messages, the developer one about 60000 characters, answered 400 invalid_value, "Initial items must not exceed 8192 tokens." Only the refusal is measured; the session counts tokens its own way, so the profile counts by an estimate.',
        },
        commandTokens: {
          max: '500',
          evidence:
            'The OpenAI guide Live conversations, read 2026-12-07: each append takes "plain-string content of up to 500 tokens". Read, not measured on the real model.',
        },
      },
    },
    profile: {
      input: ['voice', 'text'],
      output: ['voice', 'text'],
      evidence:
        'OpenAI live sessions over a socket, measured 2026-11-26 in four sessions: session.start with raw 16-bit PCM at 24 kHz and the voice marin answered session.started in 1.1 to 1.3 s; the caller was sent as appended audio, and thinking, commentary and instructions appends were each answered as appended or as an error naming the command; the session spoke and sent transcripts of both sides; session.closed carried the usage in seconds. expires_at was about two hours after the start; the upstream gives it per session, so no maximum is recorded. Other voices and audio formats are not measured.',
    },
  },
]

export function createOpenAiLiveFamily(): PiFamily<PiLiveBinding> {
  return defineLiveFamily({
    owner: OPENAI_LIVE_OWNER,
    endpoint: 'live-sessions',
    records: OPENAI_LIVE_RECORDS,
  })
}

export function officialOpenAiLiveProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'live'>[] {
  return officialLiveProfilesOf(OPENAI_LIVE_OWNER, OPENAI_LIVE_RECORDS, input)
}
