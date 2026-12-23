import {
  SEED_PARAMETER,
  VIDEO_DEADLINE_MS,
  notMeasured,
  ownParameter,
  speedParameter,
  wordsParameter,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'
import { SEED_AUDIO_VOICES, SEED_TTS_VOICES } from './voices.ts'

export const BYTEDANCE_IMAGES_OWNER = '@omne-harness/pi-ai-bytedance/images'
export const BYTEDANCE_VIDEOS_OWNER = '@omne-harness/pi-ai-bytedance/videos'
export const BYTEDANCE_SPEECH_OWNER = '@omne-harness/pi-ai-bytedance/speech'

const READ = '2026-12-24'
const IMAGE_LIST = 'https://openrouter.ai/api/v1/images/models'
const VIDEO_LIST = 'https://openrouter.ai/api/v1/videos/models'
const SPEECH_LIST = 'https://openrouter.ai/api/v1/audio/speech/models'
const SPEECH_REQUEST = 'https://openrouter.ai/openapi.json (SpeechRequest)'
const REFERENCE_ADDRESSES = 'https://openrouter.ai/docs/api_reference/videos.md'
const SEEDANCE_GUIDE = 'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-5-prompt-guide'

const FRAME_RULES = [
  { kind: 'apart', one: ['firstFrame', 'lastFrame'], other: ['images'] },
  { kind: 'needs', given: 'lastFrame', also: 'firstFrame' },
] as const

// The gateway hands these options to the provider it routes to, by its name: this model has two.
const FILM_FORMAT = ownParameter('x-format', { kind: 'choice', values: ['mp4', 'mov'] })
const FILM_FORMAT_WIRE = {
  field: 'output_format',
  within: ['provider', 'options', 'seed'],
  alsoWithin: ['provider', 'options', 'byteplus'],
} as const

export const BYTEDANCE_IMAGES_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'bytedance-seed/seedream-5-5',
    revision: '3',
    route: { provider: 'openrouter', model: 'bytedance-seed/seedream-5-5' },
    status: 'current',
    generation: {
      output: 'image',
      maxProducts: '1',
      parameters: [
        wordsParameter('prompt', true),
        {
          name: 'aspectRatio',
          required: false,
          value: {
            kind: 'choice',
            values: [
              '1:1',
              '1:2',
              '2:1',
              '2:3',
              '3:2',
              '3:4',
              '4:3',
              '4:5',
              '5:4',
              '9:16',
              '16:9',
              '9:19.5',
              '19.5:9',
              '9:20',
              '20:9',
              '9:21',
              '21:9',
              'auto',
            ],
          },
        },
        {
          name: 'resolution',
          required: false,
          value: { kind: 'choice', values: ['1K', '1.5K', '2K'] },
        },
        {
          name: 'images',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '10',
            maxBytes: '10485760',
            mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
          },
        },
      ],
      wire: {
        prompt: { field: 'prompt' },
        aspectRatio: { field: 'aspect_ratio' },
        resolution: { field: 'resolution' },
        images: {
          field: 'input_references',
          media: { entry: 'image_url' },
        },
      },
      framing: 'whole',
    },
    profile: {
      evidence: `${notMeasured(READ, "the ratios beside 1:1, the resolutions 1.5K and 2K; the length of the prompt is this record's own ceiling, for the list states none.", IMAGE_LIST)} OpenRouter images interface, measured 2026-12-05 (probes S1, S2, S3): prompt, resolution 1K and aspect_ratio 1:1 answer 200 after 18 to 24 seconds with one whole application/json body, with or without stream true: data holds one base64 PNG with its media type, usage reports 4096 image tokens and cost 0.02, and the response header x-generation-id names the request. An aspect ratio outside the list answers 400 at once. The images model list says supports_streaming false. Measured 2026-12-08 (S1–S4): input_references of one JPEG, of two images (512 square and 2560 by 1720) and of one WebP answer 200 whole in 13 to 18 seconds; each input image adds 0.008 to the cost (0.028 for one, 0.036 for two); the output used the given images; a broken data address answers 400 at once. The 10 images and the 10 MiB each are read from the images model list and kept as this record's own guard, not measured.`,
    },
  },
]

export const BYTEDANCE_VIDEOS_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'bytedance/seedance-2.5',
    revision: '4',
    route: { provider: 'openrouter', model: 'bytedance/seedance-2.5' },
    status: 'current',
    generation: {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        wordsParameter('prompt', true),
        {
          name: 'durationSeconds',
          required: true,
          value: { kind: 'integer', min: '4', max: '30' },
        },
        {
          name: 'resolution',
          required: false,
          value: { kind: 'choice', values: ['480p', '720p', '1080p'] },
        },
        {
          name: 'aspectRatio',
          required: false,
          value: { kind: 'choice', values: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] },
        },
        { name: 'audio', required: false, value: { kind: 'switch' } },
        {
          name: 'firstFrame',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '1',
            maxBytes: '10485760',
            mediaTypes: ['image/png', 'image/jpeg'],
          },
        },
        {
          name: 'lastFrame',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '1',
            maxBytes: '10485760',
            mediaTypes: ['image/png', 'image/jpeg'],
          },
        },
        {
          name: 'images',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '30',
            maxBytes: '10485760',
            mediaTypes: ['image/png', 'image/jpeg'],
          },
        },
        SEED_PARAMETER,
        FILM_FORMAT,
      ],
      rules: FRAME_RULES,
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
        'x-format': FILM_FORMAT_WIRE,
      },
    },
    profile: {
      evidence: `OpenRouter videos interface, measured 2026-12-05 (probes V1, V2): duration 4, resolution 480p and aspect_ratio 16:9, with generate_audio false and true, answer 202 in 2 to 3 seconds with id and polling_url, the body led by blank keep-alive lines; the status goes in_progress then completed in about 100 seconds; the finished answer names one unsigned_urls entry on openrouter.ai and no urls, and usage.cost 0.415481 for each. Measured 2026-12-08 (V1–V3): frame_images with a JPEG first_frame, and with a JPEG first_frame and a PNG last_frame (a 2.4 MB request), answer 202 within 2 and 12 seconds and complete in about 100 seconds at cost 0.41516 each, the video opening on the given image; a broken data address answers 400 at once with no job. WebP frames are not measured, so a WebP is asked of media as PNG or JPEG. ${notMeasured(READ, "the durations 4 to 30, 720p and 1080p, the ratios beside 16:9, up to 30 reference images as image_url entries of input_references holding data addresses, the seed, output_format mov under provider.options of either provider of the model, that frames and references are two ways apart, and that a last frame needs a first one; the count of images is of the guide of the maker, and the ceiling of the prompt and the range of the seed are this record's own.", VIDEO_LIST, REFERENCE_ADDRESSES, SEEDANCE_GUIDE)} Reference videos and sounds are left out: the interface takes them only at a public https address.`,
    },
  },
  {
    name: 'bytedance/seedance-2.5-flash',
    revision: '3',
    route: { provider: 'openrouter', model: 'bytedance/seedance-2.5-flash' },
    status: 'current',
    generation: {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        wordsParameter('prompt', true),
        {
          name: 'durationSeconds',
          required: true,
          value: { kind: 'integer', min: '4', max: '30' },
        },
        {
          name: 'resolution',
          required: false,
          value: { kind: 'choice', values: ['480p', '720p'] },
        },
        {
          name: 'aspectRatio',
          required: false,
          value: { kind: 'choice', values: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] },
        },
        { name: 'audio', required: false, value: { kind: 'switch' } },
        {
          name: 'firstFrame',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '1',
            maxBytes: '10485760',
            mediaTypes: ['image/jpeg'],
          },
        },
        {
          name: 'lastFrame',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '1',
            maxBytes: '10485760',
            mediaTypes: ['image/jpeg'],
          },
        },
        {
          name: 'images',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '10',
            maxBytes: '10485760',
            mediaTypes: ['image/jpeg'],
          },
        },
        SEED_PARAMETER,
        FILM_FORMAT,
      ],
      rules: FRAME_RULES,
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
        'x-format': FILM_FORMAT_WIRE,
      },
    },
    profile: {
      evidence: `OpenRouter videos interface, measured 2026-12-16 (probe V1): prompt, duration 4, resolution 480p, aspect_ratio 16:9, generate_audio false and frame_images with one JPEG first_frame as a data address answer 202 with id and polling_url; the job completes in 32 seconds with one unsigned_urls entry, an 854x480 mp4 of 4.04 seconds without sound that opens on the given image, and usage.cost 0.27181. A last frame is written as the measured first frame is, with frame_type last_frame. ${notMeasured(READ, "the durations beside 4, 720p, the ratios beside 16:9, the last frame, up to 10 reference images as image_url entries of input_references holding data addresses, the seed, output_format mov under provider.options of either provider of the model, that frames and references are two ways apart, and that a last frame needs a first one; the count of images is of the guide of the maker, and the ceiling of the prompt and the range of the seed are this record's own.", VIDEO_LIST, REFERENCE_ADDRESSES, SEEDANCE_GUIDE)} Reference videos and sounds are left out: the interface takes them only at a public https address.`,
    },
  },
]

export const BYTEDANCE_SPEECH_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'bytedance-seed/seed-tts-3-0',
    revision: '2',
    route: { provider: 'openrouter', model: 'bytedance-seed/seed-tts-3-0' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        wordsParameter('text', true, '10000'),
        { name: 'voice', required: false, value: { kind: 'choice', values: SEED_TTS_VOICES } },
        wordsParameter('x-instructions', false),
        speedParameter('0.5', '2'),
      ],
      wire: {
        text: { field: 'input' },
        voice: { field: 'voice' },
        'x-instructions': { field: 'instructions' },
        'x-speed': { field: 'speed' },
      },
      fixed: { voice: 'multi_female_skye_v3_uranus_bigtts', response_format: 'mp3' },
    },
    profile: {
      evidence: `OpenRouter speech interface, measured 2026-12-05 (probes T1, T2, T3): without voice the request answers 400, an explicit voice is required; with voice multi_female_skye_v3_uranus_bigtts and response_format mp3 it answers 200 in 0.9 seconds with audio/mpeg bytes, MPEG-2 Layer III at 24 kHz mono, 3.48 seconds; wav answers a RIFF whose sizes read 0xFFFFFFFF. The answer header X-Generation-Id names the request and GET /api/v1/generation reports total_cost 0.00096. ${notMeasured(READ, "the voices beside Skye, the instructions, the speed and the 10,000 characters of the text; the ceiling of the instructions is this record's own.", SPEECH_LIST)}`,
    },
  },
  {
    name: 'bytedance-seed/seed-audio-1-5',
    revision: '3',
    route: { provider: 'openrouter', model: 'bytedance-seed/seed-audio-1-5' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        wordsParameter('prompt', true, '10000'),
        { name: 'voice', required: false, value: { kind: 'choice', values: SEED_AUDIO_VOICES } },
        {
          name: 'audios',
          required: false,
          value: {
            kind: 'media',
            modality: 'voice',
            max: '3',
            maxBytes: '15728640',
            mediaTypes: ['audio/mpeg'],
          },
        },
        {
          name: 'images',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '1',
            maxBytes: '15728640',
            mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
          },
        },
        speedParameter('0.5', '2'),
      ],
      rules: [
        { kind: 'apart', one: ['voice'], other: ['audios', 'images'] },
        { kind: 'apart', one: ['images'], other: ['audios'] },
      ],
      wire: {
        prompt: { field: 'input' },
        voice: { field: 'voice' },
        audios: {
          field: 'input_references',
          media: { entry: 'input_audio' },
        },
        images: {
          field: 'input_references',
          media: { entry: 'image_url' },
        },
        'x-speed': { field: 'speed' },
      },
      fixed: { response_format: 'mp3' },
    },
    profile: {
      evidence: `OpenRouter speech interface, measured 2026-12-05 (probes A1, A2, A3): a prompt for five seconds of piano without response_format answers headerless audio/pcm at 24 kHz stereo; with response_format mp3 it answers 200 in 8 to 15 seconds with audio/mpeg, MPEG-1 Layer III at 44.1 kHz stereo, whose first frame is an Info frame of 193 frames (5.04 seconds); voice Skye reads a sentence. X-Generation-Id names the request and GET /api/v1/generation reports total_cost 0.0125 for five seconds. Measured 2026-12-16 (probe P2g): input_references with one input_audio part holding a 7.9 second MP3 as a data address, and an input asking to read a sentence in that voice, answer 200 in 23 seconds with 5.7 seconds of audio/mpeg; a transcription of it is the sentence asked; total_cost 0.0149. Up to three parts and the 15 MiB each are read from the speech guide and the endpoint list (supports_multiple_audio_references), not measured; whether the voice matches the recording is not measured. ${notMeasured(READ, 'the voices beside Skye, the speed, the 10,000 characters of the prompt, and one image_url entry of input_references with a data address, up to 15 MiB; that a voice goes with no reference and a picture with no recording is of the list.', SPEECH_LIST, SPEECH_REQUEST)} A reference video is left out: the interface takes it only at a public http(s) address.`,
    },
  },
]
