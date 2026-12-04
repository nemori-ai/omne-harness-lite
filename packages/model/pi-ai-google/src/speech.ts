import type { GenerationRecord } from '@omne-harness/pi-ai-transport/family-kit'

export const GOOGLE_SPEECH_OWNER = '@omne-harness/pi-ai-google-speech'

/** The speech records of the family: the one model the release serves on the speech interface. */
export const GOOGLE_SPEECH_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'google/gemini-3.8-flash-tts',
    revision: '1',
    route: { provider: 'openrouter', model: 'google/gemini-3.8-flash-tts' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        // The length is a coarse guard of this record's own, not a measured ceiling of the model.
        { name: 'text', required: true, value: { kind: 'text', maxLength: '4096' } },
        { name: 'voice', required: false, value: { kind: 'choice', values: ['Kore'] } },
      ],
      wire: {
        text: { field: 'input' },
        voice: { field: 'voice' },
      },
    },
    profile: {
      evidence:
        'OpenRouter speech interface, measured 2026-12-02 (probes OE, OF, OH): a submission answers 200 in 2.8 seconds with the audio/wav bytes as the body; the answer header X-Generation-Id names the request; the answer carries no cost, and GET /api/v1/generation?id= reports total_cost for speech as well (OH). The text goes in input and the voice in voice; the sample named the voice Kore.',
    },
  },
]
