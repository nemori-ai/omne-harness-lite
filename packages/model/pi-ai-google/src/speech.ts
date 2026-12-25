import {
  notMeasured,
  wordsParameter,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'
import { GEMINI_VOICES } from './voices.ts'

export const GOOGLE_SPEECH_OWNER = '@omne-harness/pi-ai-google-speech'

/** The speech records of the family: the one model the release serves on the speech interface. */
export const GOOGLE_SPEECH_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'google/gemini-3.8-flash-tts',
    revision: '2',
    route: { provider: 'openrouter', model: 'google/gemini-3.8-flash-tts' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        wordsParameter('text', true),
        { name: 'voice', required: false, value: { kind: 'choice', values: GEMINI_VOICES } },
        wordsParameter('x-instructions', false),
      ],
      wire: {
        text: { field: 'input' },
        voice: { field: 'voice' },
        'x-instructions': { field: 'instructions' },
      },
    },
    profile: {
      evidence: `OpenRouter speech interface, measured 2026-12-02 (probes OE, OF, OH): a submission answers 200 in 2.8 seconds with the audio/wav bytes as the body; the answer header X-Generation-Id names the request; the answer carries no cost, and GET /api/v1/generation?id= reports total_cost for speech as well (OH). The text goes in input and the voice in voice; the sample named the voice Kore. ${notMeasured('2026-12-24', "the 29 voices beside Kore and the instructions; the ceilings of the text and the instructions are this record's own, for the list states none.", 'https://openrouter.ai/api/v1/audio/speech/models')}`,
    },
  },
]
