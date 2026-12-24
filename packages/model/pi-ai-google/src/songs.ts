import {
  SEED_PARAMETER,
  notMeasured,
  wordsParameter,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'

export const GOOGLE_SONG_OWNER = '@omne-harness/pi-ai-google-songs'

/** The song records of the family: the models that answer a chat message with a whole song. */
export const GOOGLE_SONG_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'google/lyria-4',
    revision: '2',
    route: { provider: 'openrouter', model: 'google/lyria-4' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        wordsParameter('prompt', true),
        wordsParameter('lyrics', false),
        {
          name: 'audios',
          required: false,
          value: {
            kind: 'media',
            modality: 'voice',
            max: '1',
            maxBytes: '15728640',
            mediaTypes: ['audio/mpeg', 'audio/wav'],
          },
        },
        SEED_PARAMETER,
      ],
      wire: {
        prompt: { field: 'content' },
        lyrics: { field: 'content', lead: 'Lyrics:' },
        audios: {
          field: 'content',
          media: { entry: 'sound', formats: { 'audio/mpeg': 'mp3', 'audio/wav': 'wav' } },
        },
        seed: { field: 'seed' },
      },
      fixed: { modalities: ['text', 'audio'] },
    },
    profile: {
      evidence: `OpenRouter chat completions, measured 2026-12-16 (probes L1, L2, L3): without modalities the request answers 400 "google/lyria-4 requires modalities to include audio. Set modalities [text, audio] and stream true."; with them and stream true one user message streams the title, a description and the sections as words, then the whole song as one delta.audio.data of base64, an MP3 with an ID3 tag of 48 kHz stereo and 45.5 seconds (about 1.1 MB), then a last part whose usage reports cost 0.1. A "Lyrics:" section after the prompt is sung: the transcription of the song of L3 is its four lines. The length of 45 seconds to 5 minutes is read from the model list, not measured; the prompt sets it. ${notMeasured('2026-12-24', "one instrumental MP3 or WAV as an input_audio part of the message, and the seed; the ceilings of the words, the 15 MiB of the sound and the range of the seed are this record's own.", 'https://openrouter.ai/api/v1/models?output_modalities=audio', 'https://openrouter.ai/docs/guides/overview/multimodal/audio.md', 'https://ai.google.dev/gemini-api/docs/music-generation')}`,
    },
  },
]
