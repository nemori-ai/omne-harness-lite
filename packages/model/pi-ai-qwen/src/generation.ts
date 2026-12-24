import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  SEED_PARAMETER,
  VIDEO_DEADLINE_MS,
  defineGenerationFamily,
  notMeasured,
  officialGenerationProfilesOf,
  ownParameter,
  speedParameter,
  wordsParameter,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'
import { QWEN3_TTS_VOICES, QWEN_AUDIO_FLASH_VOICES, QWEN_AUDIO_PLUS_VOICES } from './voices.ts'

export const QWEN_VIDEOS_OWNER = '@omne-harness/pi-ai-qwen/videos'
export const QWEN_SPEECH_OWNER = '@omne-harness/pi-ai-qwen/speech'
export const QWEN_TRANSCRIPTIONS_OWNER = '@omne-harness/pi-ai-qwen/transcriptions'

const READ = '2026-12-24'
const SPEECH_LIST = 'https://openrouter.ai/api/v1/audio/speech/models'
const REFERENCES = notMeasured(
  READ,
  "the 25,000 characters of the prompt, up to 50 reference images as image_url entries of input_references holding data addresses, and the seed, whose range is this record's own.",
  'https://openrouter.ai/api/v1/videos/models',
  'https://openrouter.ai/docs/api_reference/videos.md',
  'https://www.alibabacloud.com/help/en/model-studio/happywan-video-generation-api-reference.md',
)
const VIDEO_ADDRESSES =
  'Reference videos and sounds are left out here: the interface takes them only at a public https address.'

const frame = {
  kind: 'media',
  modality: 'image',
  max: '1',
  maxBytes: '10485760',
  mediaTypes: ['image/jpeg'],
} as const
const HDR_RULES = [
  { kind: 'needs', given: 'x-dynamicRange', also: 'resolution' },
  { kind: 'when', given: 'x-dynamicRange', is: 'hdr', limits: 'resolution', among: ['4K'] },
] as const
const happyWan = (
  model: string,
  resolutions: readonly [string, ...string[]],
  evidence: string,
  hdr = false,
): GenerationRecord => ({
  name: model,
  revision: '3',
  route: { provider: 'openrouter', model },
  status: 'current',
  generation: {
    output: 'video',
    maxProducts: '1',
    deadlineMs: VIDEO_DEADLINE_MS,
    parameters: [
      wordsParameter('prompt', true, '25000'),
      { name: 'durationSeconds', required: true, value: { kind: 'integer', min: '2', max: '45' } },
      {
        name: 'resolution',
        required: false,
        value: { kind: 'choice', values: resolutions },
      },
      {
        name: 'aspectRatio',
        required: false,
        value: { kind: 'choice', values: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] },
      },
      { name: 'audio', required: false, value: { kind: 'switch' } },
      { name: 'firstFrame', required: false, value: frame },
      { name: 'lastFrame', required: false, value: frame },
      { name: 'images', required: false, value: { ...frame, max: '50' } },
      SEED_PARAMETER,
      ...(hdr
        ? [ownParameter('x-dynamicRange', { kind: 'choice', values: ['sdr', 'hdr'] } as const)]
        : []),
    ],
    rules: [
      { kind: 'apart', one: ['firstFrame', 'lastFrame'], other: ['images'] },
      ...(hdr ? HDR_RULES : []),
    ],
    wire: {
      prompt: { field: 'prompt' },
      durationSeconds: { field: 'duration' },
      resolution: { field: 'resolution' },
      aspectRatio: { field: 'aspect_ratio' },
      audio: { field: 'generate_audio' },
      firstFrame: {
        field: 'frame_images',
        media: { entry: 'image_url', frame: 'first_frame' },
      },
      lastFrame: {
        field: 'frame_images',
        media: { entry: 'image_url', frame: 'last_frame' },
      },
      images: { field: 'input_references', media: { entry: 'image_url' } },
      seed: { field: 'seed' },
      ...(hdr
        ? {
            'x-dynamicRange': {
              field: 'dynamic_range',
              within: ['provider', 'options', 'alibaba'],
            } as const,
          }
        : {}),
    },
  },
  profile: { evidence: `${evidence} ${REFERENCES} ${VIDEO_ADDRESSES}` },
})

export const QWEN_VIDEOS_RECORDS: readonly GenerationRecord[] = [
  happyWan(
    'alibaba/happywan',
    ['480p', '720p', '1080p'],
    'OpenRouter videos interface, measured 2026-12-16 (probe V3): prompt, duration 2, resolution 480p, aspect_ratio 16:9, generate_audio false and frame_images with a JPEG first_frame and the same JPEG as last_frame, both data addresses, answer 202; the job completes in 155 seconds with one unsigned_urls entry, an 854x480 mp4 of 2.04 seconds without sound that opens and ends on the given image, and usage.cost 0.10. The durations 2 to 45, 720p and 1080p and the other ratios are read from the videos model list, not measured.',
  ),
  happyWan(
    'alibaba/happywan-prime',
    ['480p', '720p', '1080p', '4K'],
    'OpenRouter videos interface, measured 2026-12-16 (probe V4): prompt, duration 2, resolution 480p, aspect_ratio 16:9 and frame_images with a JPEG first_frame as a data address, without generate_audio, answer 202; the job completes in 43 seconds with one unsigned_urls entry, an 854x480 mp4 of 2.04 seconds with sound (so sound is on when not asked), and usage.cost 0.136. The durations 2 to 45, 720p to 4K, the other ratios, generate_audio false and the last frame are read from the videos model list, not measured here; they are measured on alibaba/happywan. dynamic_range under provider.options.alibaba is of the same list and of the interface of the maker, which takes hdr at 4K only; not measured.',
    true,
  ),
]

type Delivery = Readonly<{
  maxLength?: string
  speed: readonly [string, string]
  instructions?: boolean
}>
const speech = (
  model: string,
  voices: readonly [string, ...string[]] | null,
  evidence: string,
  { maxLength, speed, instructions = false }: Delivery,
): GenerationRecord => ({
  name: model,
  revision: '2',
  route: { provider: 'openrouter', model },
  status: 'current',
  generation: {
    output: 'voice',
    maxProducts: '1',
    parameters: [
      wordsParameter('text', true, maxLength),
      ...(voices === null
        ? []
        : [{ name: 'voice', required: false, value: { kind: 'choice', values: voices } } as const]),
      ...(instructions ? [wordsParameter('x-instructions', false)] : []),
      speedParameter(...speed),
    ],
    wire: {
      text: { field: 'input' },
      ...(voices === null ? {} : { voice: { field: 'voice' } }),
      ...(instructions ? { 'x-instructions': { field: 'instructions' } } : {}),
      'x-speed': { field: 'speed' },
    },
    fixed: { ...(voices === null ? {} : { voice: voices[0] }), response_format: 'mp3' },
  },
  profile: { evidence },
})

export const QWEN_SPEECH_RECORDS: readonly GenerationRecord[] = [
  speech(
    'qwen/qwen-audio-3.1-tts-flash',
    QWEN_AUDIO_FLASH_VOICES,
    `OpenRouter speech interface, upstream Alibaba, measured 2026-12-16 (probes S1a, S1b): without voice the request answers 400 "An explicit voice is required for this TTS provider."; with voice longanhuan_v3.1 and response_format mp3 it answers 200 in 1.9 seconds with audio/mpeg, mono 24 kHz, 3.8 seconds; GET /api/v1/generation reports total_cost 0.00009065. ${notMeasured(READ, "the 152 other voices, the instructions and the speed; the ceilings of the words are this record's own, for the list states none.", SPEECH_LIST)}`,
    { speed: ['0.5', '2'], instructions: true },
  ),
  speech(
    'qwen/qwen-audio-3.1-tts-plus',
    QWEN_AUDIO_PLUS_VOICES,
    `OpenRouter speech interface, upstream Alibaba, measured 2026-12-16 (probes S2a, S2b): without voice the request answers 400 "An explicit voice is required for this TTS provider."; with voice longanlingxin_v3.1 and response_format mp3 it answers 200 in 2.9 seconds with audio/mpeg, mono 24 kHz, 3.3 seconds; total_cost 0.00147. ${notMeasured(READ, "the 3 other voices, the instructions and the speed; the ceilings of the words are this record's own, for the list states none.", SPEECH_LIST)}`,
    { speed: ['0.5', '2'], instructions: true },
  ),
  speech(
    'qwen/qwen-audio-3.1-tts-next',
    null,
    `OpenRouter speech interface, upstream Alibaba, measured 2026-12-16 (probe P2b): input and response_format mp3, without voice, answer 200 in 19.7 seconds with audio/mpeg of 6.4 seconds whose transcription is the input; total_cost 0.00058. With one input_audio reference part, with or without its transcript (probes P2, P2c, P2d), it answers 200 but the transcription is not the input, so the record takes no reference recording. ${notMeasured(READ, 'the 3,000 characters of the text and the speed.', SPEECH_LIST)}`,
    { maxLength: '3000', speed: ['0.5', '2'] },
  ),
  speech(
    'qwen/qwen3-tts-1.7b',
    QWEN3_TTS_VOICES,
    `OpenRouter speech interface, upstream Together, measured 2026-12-16 (probes S4a, S4b): without voice the request answers 400 "An explicit voice is required for this TTS provider."; with voice vivian and response_format mp3 it answers 200 in 0.5 seconds with audio/mpeg, mono 24 kHz, 4.0 seconds; total_cost 0.00098. ${notMeasured(READ, "the 8 other voices and the speed, which one of the two providers of this model does not list; the ceiling of the text is this record's own, for the list states none.", SPEECH_LIST)}`,
    { speed: ['0.25', '4'] },
  ),
]

const SOUND_FORMATS = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
} as const

const SOUND_TYPES = Object.keys(SOUND_FORMATS) as [string, ...string[]]

export const QWEN_TRANSCRIPTIONS_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'qwen/qwen3-asr-0.6b',
    revision: '2',
    route: { provider: 'openrouter', model: 'qwen/qwen3-asr-0.6b' },
    status: 'current',
    generation: {
      output: 'text',
      maxProducts: '1',
      parameters: [
        {
          name: 'sourceAudio',
          required: true,
          value: {
            kind: 'media',
            modality: 'voice',
            max: '1',
            maxBytes: '25000000',
            mediaTypes: SOUND_TYPES,
          },
        },
        { name: 'language', required: false, value: { kind: 'text', maxLength: '16' } },
      ],
      wire: {
        sourceAudio: {
          field: 'input_audio',
          media: { entry: 'sound', single: true, formats: SOUND_FORMATS },
        },
        language: { field: 'language' },
      },
    },
    profile: {
      evidence:
        'OpenRouter transcription interface, not measured by a call of its own. Its documentation and OpenAPI description, read 2026-12-23, give the endpoint, the body (model, input_audio with raw base64 and a format, language), the answer (text, usage with seconds, tokens and cost) and the limit of 25 MB; the model list read the same day gives the price per second of sound. The converter engine of the release sent this body to this model before Model did.',
    },
  },
]

/** The generation families of Alibaba on the openrouter provider, one per interface. */
export function createQwenGenerationFamilies(): readonly PiFamily<PiGenerationBinding>[] {
  return [
    defineGenerationFamily({
      owner: QWEN_VIDEOS_OWNER,
      endpoint: 'videos',
      records: QWEN_VIDEOS_RECORDS,
    }),
    defineGenerationFamily({
      owner: QWEN_SPEECH_OWNER,
      endpoint: 'speech',
      records: QWEN_SPEECH_RECORDS,
    }),
    defineGenerationFamily({
      owner: QWEN_TRANSCRIPTIONS_OWNER,
      endpoint: 'transcriptions',
      records: QWEN_TRANSCRIPTIONS_RECORDS,
    }),
  ]
}

/** The official generation profiles of the Alibaba video, speech and transcription models. */
export function officialQwenGenerationProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return [
    ...officialGenerationProfilesOf(QWEN_VIDEOS_OWNER, QWEN_VIDEOS_RECORDS, input),
    ...officialGenerationProfilesOf(QWEN_SPEECH_OWNER, QWEN_SPEECH_RECORDS, input),
    ...officialGenerationProfilesOf(QWEN_TRANSCRIPTIONS_OWNER, QWEN_TRANSCRIPTIONS_RECORDS, input),
  ]
}
