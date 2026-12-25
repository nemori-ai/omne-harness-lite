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
const SEEDANCE_TUTORIAL = 'https://docs.byteplus.com/en/docs/ModelArk/seedance-2-6'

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

type Types = readonly [string, ...string[]]
const picture = (max: string, mediaTypes: Types) =>
  ({ kind: 'media', modality: 'image', max, maxBytes: '10485760', mediaTypes }) as const

const seedance = (
  model: string,
  revision: string,
  given: Readonly<{ resolutions: Types; images: string; types: Types; evidence: string }>,
): GenerationRecord => ({
  name: model,
  revision,
  route: { provider: 'openrouter', model },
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
        value: { kind: 'choice', values: given.resolutions },
      },
      {
        name: 'aspectRatio',
        required: false,
        value: { kind: 'choice', values: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] },
      },
      { name: 'audio', required: false, value: { kind: 'switch' } },
      { name: 'firstFrame', required: false, value: picture('1', given.types) },
      { name: 'lastFrame', required: false, value: picture('1', given.types) },
      { name: 'images', required: false, value: picture(given.images, given.types) },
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
      firstFrame: { field: 'frame_images', media: { entry: 'image_url', frame: 'first_frame' } },
      lastFrame: { field: 'frame_images', media: { entry: 'image_url', frame: 'last_frame' } },
      images: { field: 'input_references', media: { entry: 'image_url' } },
      seed: { field: 'seed' },
      'x-format': FILM_FORMAT_WIRE,
    },
  },
  profile: { evidence: given.evidence },
})

const FILMS_BY_ADDRESS =
  'Reference videos and sounds are left out, and with them changing a film and going on from one: a data address of either answers 400 at once, "Only HTTPS URLs are allowed" (probes R1, R2 on bytedance/seedance-2.6-flash, 2026-12-24).'

export const BYTEDANCE_VIDEOS_RECORDS: readonly GenerationRecord[] = [
  seedance('bytedance/seedance-2.5', '4', {
    resolutions: ['480p', '720p', '1080p'],
    images: '30',
    types: ['image/png', 'image/jpeg'],
    evidence: `OpenRouter videos interface, measured 2026-12-05 (probes V1, V2): duration 4, resolution 480p and aspect_ratio 16:9, with generate_audio false and true, answer 202 in 2 to 3 seconds with id and polling_url, the body led by blank keep-alive lines; the status goes in_progress then completed in about 100 seconds; the finished answer names one unsigned_urls entry on openrouter.ai and no urls, and usage.cost 0.415481 for each. Measured 2026-12-08 (V1–V3): frame_images with a JPEG first_frame, and with a JPEG first_frame and a PNG last_frame (a 2.4 MB request), answer 202 within 2 and 12 seconds and complete in about 100 seconds at cost 0.41516 each, the video opening on the given image; a broken data address answers 400 at once with no job. WebP frames are not measured, so a WebP is asked of media as PNG or JPEG. ${notMeasured(READ, "the durations 4 to 30, 720p and 1080p, the ratios beside 16:9, up to 30 reference images as image_url entries of input_references holding data addresses, the seed, output_format mov under provider.options of either provider of the model, that frames and references are two ways apart, and that a last frame needs a first one; the count of images is of the guide of the maker, and the ceiling of the prompt and the range of the seed are this record's own.", VIDEO_LIST, REFERENCE_ADDRESSES, SEEDANCE_GUIDE)} Reference videos and sounds are left out: the interface takes them only at a public https address.`,
  }),
  seedance('bytedance/seedance-2.5-flash', '3', {
    resolutions: ['480p', '720p'],
    images: '10',
    types: ['image/jpeg'],
    evidence: `OpenRouter videos interface, measured 2026-12-16 (probe V1): prompt, duration 4, resolution 480p, aspect_ratio 16:9, generate_audio false and frame_images with one JPEG first_frame as a data address answer 202 with id and polling_url; the job completes in 32 seconds with one unsigned_urls entry, an 854x480 mp4 of 4.04 seconds without sound that opens on the given image, and usage.cost 0.27181. A last frame is written as the measured first frame is, with frame_type last_frame. ${notMeasured(READ, "the durations beside 4, 720p, the ratios beside 16:9, the last frame, up to 10 reference images as image_url entries of input_references holding data addresses, the seed, output_format mov under provider.options of either provider of the model, that frames and references are two ways apart, and that a last frame needs a first one; the count of images is of the guide of the maker, and the ceiling of the prompt and the range of the seed are this record's own.", VIDEO_LIST, REFERENCE_ADDRESSES, SEEDANCE_GUIDE)} Reference videos and sounds are left out: the interface takes them only at a public https address.`,
  }),
  seedance('bytedance/seedance-2.6', '1', {
    resolutions: ['720p', '1080p', '4K'],
    images: '30',
    types: ['image/png', 'image/jpeg', 'image/webp'],
    evidence: `OpenRouter videos interface, upstream Seed, measured 2026-12-24 (probes S0, S1, S2): prompt, duration 6, resolution 720p, aspect_ratio 16:9, generate_audio true and seed 7 answer 202 and complete with one 1280x720 H.264 mp4 of 6.08 seconds with sound, usage.cost 1.52685 (0.0000117 a token, 145 frames of width by height over 1024); the two shots of the prompt and its two Chinese lines are in it, by a transcription. input_references of one PNG and one WebP as data addresses, duration 4, 720p: 4.06 seconds, cost 1.02141, the face and the shop of the pictures kept over a cut. resolution 4K with one square JPEG first_frame and no aspect_ratio: a 2880x2880 10-bit HEVC mp4 of 4.04 seconds opening on the picture, cost 4.08564: the price is that of the area of 3840x2160, whatever the shape. The jobs took 125 to 225 seconds. 31 pictures answer 400 "expected at most 30 images" (P5). ${notMeasured(READ, "1080p, the durations beside 4 and 6, the ratios beside 16:9 and 1:1, a last frame, generate_audio false and output_format mov, all measured on bytedance/seedance-2.6-flash but for the ratios; the ceiling of the prompt and the range of the seed are this record's own.", VIDEO_LIST, SEEDANCE_TUTORIAL)} ${FILMS_BY_ADDRESS}`,
  }),
  seedance('bytedance/seedance-2.6-flash', '1', {
    resolutions: ['720p', '1080p'],
    images: '10',
    types: ['image/png', 'image/jpeg', 'image/webp'],
    evidence: `OpenRouter videos interface, upstream Seed, measured 2026-12-24 (probes F0 to F3): prompt, duration 6, resolution 720p, aspect_ratio 16:9, generate_audio true and seed 7 answer 202 and complete with one 1280x720 H.264 mp4 of 6.08 seconds with sound, usage.cost 0.61335 (0.0000047 a token, frames of width by height over 1024); the two shots of the prompt and its two Chinese lines are in it, by a transcription. A JPEG first_frame and a WebP last_frame with aspect_ratio 9:16: a 1280x720 film of 4.06 seconds from the one picture to the other, the ratio not followed, cost 0.41031. input_references of one PNG and one WebP with a seed and output_format mov under provider.options of seed and byteplus: a mov of H.264 4:4:4 with pcm sound, cost 0.41031. resolution 1080p, aspect_ratio 1:1 and generate_audio false: a silent 1440x1440 10-bit HEVC mp4, cost 0.824985. The jobs took 57 to 226 seconds. 480p answers 400 (R9), and so do 11 pictures, "expected at most 10 images" (P4). A photographic face made by another model answers 400 at once, "may contain real person" (R10); one made by bytedance-seed/seedream-5-5 is taken. A first frame beside a reference picture is accepted (R8, 202), but the job failed without a charge, "the output audio may be related to copyright restrictions", and the documents set the two ways apart, so the record does too. ${notMeasured(READ, "the durations beside 4 and 6 and the ratios beside 16:9 and 1:1; the ceiling of the prompt and the range of the seed are this record's own.", VIDEO_LIST, SEEDANCE_TUTORIAL)} ${FILMS_BY_ADDRESS}`,
  }),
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
