import {
  SEED_PARAMETER,
  VIDEO_DEADLINE_MS,
  notMeasured,
  ownParameter,
  speedParameter,
  wordsParameter,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'
import { FAL_READ, falSchema } from './schema.ts'

// Every medium these models take is put in fal's store first; the request names the address it gives.
type Types = readonly [string, ...string[]]
const IMAGES: Types = ['image/jpeg', 'image/png', 'image/webp']
const VIDEOS: Types = ['video/mp4', 'video/quicktime']
const SOUNDS: Types = ['audio/mpeg', 'audio/wav']
const TYPES = { image: IMAGES, video: VIDEOS, voice: SOUNDS } as const
const ONE = { entry: 'address', delivery: 'upload', single: true } as const
const LIST = { entry: 'address', delivery: 'upload' } as const
const media = (modality: 'image' | 'video' | 'voice', max: string, mebibytes: number) =>
  ({
    kind: 'media',
    modality,
    max,
    maxBytes: String(mebibytes * 1_048_576),
    mediaTypes: TYPES[modality],
  }) as const
const prompt = (required: boolean, maxLength: string) =>
  wordsParameter('prompt', required, maxLength)
const seconds = (min: string, max: string, required = true) =>
  ({ name: 'durationSeconds', required, value: { kind: 'integer', min, max } }) as const
const choice = (name: 'resolution' | 'aspectRatio', values: readonly [string, ...string[]]) =>
  ({ name, required: false, value: { kind: 'choice', values } }) as const
const audio = { name: 'audio', required: false, value: { kind: 'switch' } } as const
const billed = (unit: string) => ({ header: 'x-fal-billable-units', unit })
const record = (
  model: string,
  generation: GenerationRecord['generation'],
  evidence: string,
  /** What the record takes from the public schema of the model without a call of its own. */
  schema: string,
): GenerationRecord => ({
  name: model,
  revision: generation.deadlineMs === undefined ? '2' : '3',
  route: { provider: 'fal', model },
  status: 'current',
  generation,
  profile: { evidence: `${evidence} ${notMeasured(FAL_READ, schema, falSchema(model))}` },
})

const REWRITE = ownParameter('x-rewritePrompt', { kind: 'switch' })
const FORMAT = ownParameter('x-format', { kind: 'choice', values: ['mp3', 'wav'] })
const REWRITE_WIRE = { field: 'enable_prompt_expansion' } as const
const FORMAT_WIRE = { field: 'output_format' } as const
// The schema counts what is not English against a ceiling of its own.
const klingPrompt = (required: boolean) =>
  ({
    name: 'prompt',
    required,
    value: { kind: 'text', maxLength: '52000', otherMaxLength: '22000' },
  }) as const

const KLING_RESOLUTIONS = ['480p', '1080p'] as const
const PIXVERSE_RESOLUTIONS = ['480p', '720p', '1080p', '2K'] as const
const PIXVERSE_WIRE = { field: 'resolution', values: { '2K': '2k' } }
const PIXVERSE_RATIOS = ['16:9', '4:3', '3:2', '21:9', '1:1', '9:16', '3:4', '2:3'] as const
const MAGI_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const
const WAN_RESOLUTIONS = ['480p', '720p', '1080p'] as const
// The languages the model can dub a video into, as its schema names them.
const DUBBED = [
  'zh',
  'en',
  'ja',
  'ko',
  'de',
  'fr',
  'pt-BR',
  'th',
  'id',
  'vi',
  'ms',
  'fil',
  'it',
  'ru',
  'nl',
  'pl',
  'tr',
  'sv',
  'es-ES',
  'es-MX',
  'ar',
  'pt-PT',
  'fi',
  'da',
  'no',
  'cs',
  'hu',
  'el',
  'ro',
  'hi',
] as const

// The range the schema of Magi 2 states for its seed.
const MAGI_SEED = {
  name: 'seed',
  required: false,
  value: { kind: 'integer', min: '0', max: '4294967295' },
} as const
const SEED_WIRE = { field: 'seed' } as const
const OWN_SEED = "the range of the seed is this record's own"

export const FAL_MEDIA_RECORDS: readonly GenerationRecord[] = [
  record(
    'kling/v4.5-preview/text-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        klingPrompt(true),
        seconds('3', '45'),
        choice('resolution', KLING_RESOLUTIONS),
        choice('aspectRatio', ['auto', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9']),
      ],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        resolution: { field: 'resolution' },
        aspectRatio: { field: 'aspect_ratio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F1): prompt, duration 3, resolution 480p and aspect_ratio 16:9 complete with one 848x480 mp4 of 3.04 seconds with sound; x-fal-billable-units reads 0.7462 and the price list names the unit seconds. Without a duration the model picks one from the prompt, up to 30 seconds, so the record asks for it.`,
    'the durations 3 to 45, 1080p, the other ratios with auto, and the length of the prompt.',
  ),
  record(
    'kling/v4.5-preview/image-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        klingPrompt(false),
        { name: 'firstFrame', required: false, value: media('image', '1', 10) },
        { name: 'lastFrame', required: false, value: media('image', '1', 10) },
        seconds('3', '45'),
        choice('resolution', KLING_RESOLUTIONS),
      ],
      rules: [
        { kind: 'some', of: ['firstFrame', 'lastFrame'] },
        { kind: 'needs', given: 'lastFrame', also: 'prompt' },
      ],
      wire: {
        prompt: { field: 'prompt' },
        firstFrame: { field: 'start_image_url', media: ONE },
        lastFrame: { field: 'end_image_url', media: ONE },
        durationSeconds: { field: 'duration' },
        resolution: { field: 'resolution' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F2): a JPEG uploaded to the fal store first and named as start_image_url and end_image_url, with prompt, duration 3 and resolution 480p, completes with one 848x480 mp4 of 3.04 seconds with sound that opens on the image; x-fal-billable-units reads 0.7462 (seconds).`,
    'the durations 3 to 45, 1080p, the length of the prompt, a last frame without a first one, and that it needs a prompt.',
  ),
  record(
    'pixverse/v7/text-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(true, '20000'),
        seconds('3', '60'),
        choice('resolution', PIXVERSE_RESOLUTIONS),
        choice('aspectRatio', PIXVERSE_RATIOS),
        audio,
        SEED_PARAMETER,
      ],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        resolution: PIXVERSE_WIRE,
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio_switch' },
        seed: SEED_WIRE,
      },
      usage: billed('units'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F3): prompt, duration 3 and resolution 480p complete with one 854x480 mp4 of 3.04 seconds without sound; x-fal-billable-units reads 24 and the price list names the unit units.`,
    `the durations 3 to 60, the other resolutions, the ratios, generate_audio_switch, the 20,000 characters of the prompt and the seed; ${OWN_SEED}.`,
  ),
  record(
    'pixverse/v7/image-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(false, '20000'),
        { name: 'firstFrame', required: true, value: media('image', '1', 10) },
        seconds('3', '60'),
        choice('resolution', PIXVERSE_RESOLUTIONS),
        audio,
        SEED_PARAMETER,
      ],
      wire: {
        prompt: { field: 'prompt' },
        firstFrame: { field: 'image_url', media: ONE },
        durationSeconds: { field: 'duration' },
        resolution: PIXVERSE_WIRE,
        audio: { field: 'generate_audio_switch' },
        seed: SEED_WIRE,
      },
      usage: billed('units'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F4): a JPEG uploaded to the fal store first and named as image_url, with prompt, duration 3 and resolution 480p, completes with one 854x480 mp4 of 3.04 seconds without sound; x-fal-billable-units reads 24 (units). The image sets the ratio.`,
    `the durations 3 to 60, the other resolutions, generate_audio_switch, the 20,000 characters of the prompt and the seed; ${OWN_SEED}.`,
  ),
  record(
    'sand-ai/magi-2/text-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(true, '15000'),
        seconds('4', '30'),
        choice('aspectRatio', MAGI_RATIOS),
        audio,
        MAGI_SEED,
        REWRITE,
      ],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio' },
        seed: SEED_WIRE,
        'x-rewritePrompt': REWRITE_WIRE,
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F5): prompt, duration 4 and generate_audio false complete with one 1920x1080 mp4 of 4.24 seconds without sound; x-fal-billable-units reads 4 and the price list names the unit seconds. Sound is on unless asked off.`,
    'the durations 4 to 30, the ratios, the 15,000 characters of the prompt, the seed and the switch of the rewriting.',
  ),
  record(
    'sand-ai/magi-2/image-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(false, '15000'),
        { name: 'firstFrame', required: true, value: media('image', '1', 10) },
        { name: 'lastFrame', required: false, value: media('image', '1', 10) },
        seconds('4', '30'),
        choice('aspectRatio', MAGI_RATIOS),
        audio,
        MAGI_SEED,
        REWRITE,
      ],
      wire: {
        prompt: { field: 'prompt' },
        firstFrame: { field: 'image_url', media: ONE },
        lastFrame: { field: 'end_image_url', media: ONE },
        durationSeconds: { field: 'duration' },
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio' },
        seed: SEED_WIRE,
        'x-rewritePrompt': REWRITE_WIRE,
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F6): a JPEG uploaded to the fal store first and named as image_url and end_image_url, with prompt, duration 4 and generate_audio false, completes with one 1920x1080 mp4 of 4.24 seconds without sound; x-fal-billable-units reads 4 (seconds).`,
    'the durations 4 to 30, the ratios, the 15,000 characters of the prompt, the seed and the switch of the rewriting.',
  ),
  record(
    'sand-ai/magi-2/reference-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(false, '15000'),
        { name: 'images', required: false, value: media('image', '10', 10) },
        { name: 'videos', required: false, value: media('video', '5', 100) },
        { name: 'audios', required: false, value: media('voice', '5', 15) },
        seconds('4', '30'),
        choice('aspectRatio', MAGI_RATIOS),
        audio,
        MAGI_SEED,
        REWRITE,
      ],
      rules: [{ kind: 'some', of: ['prompt', 'images', 'videos', 'audios'] }],
      wire: {
        prompt: { field: 'prompt' },
        images: { field: 'reference_image_urls', media: LIST },
        videos: { field: 'reference_video_urls', media: LIST },
        audios: { field: 'reference_audio_urls', media: LIST },
        durationSeconds: { field: 'duration' },
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio' },
        seed: SEED_WIRE,
        'x-rewritePrompt': REWRITE_WIRE,
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe P5): one JPEG and one 7.9 second MP3 uploaded to the fal store first and named in reference_image_urls and reference_audio_urls, with prompt, duration 4, aspect_ratio 16:9 and generate_audio true, complete with one 1920x1080 mp4 of 4.24 seconds with sound, the person of the image speaking; x-fal-billable-units reads 4 (seconds). The byte ceilings of videos and sounds are this record's own guard.`,
    'the reference videos, the counts (10 images, 5 videos, 5 sounds of 2 to 30 seconds), the durations 4 to 30, the 15,000 characters of the prompt, that a reference may stand without one, the seed and the switch of the rewriting.',
  ),
  {
    ...record(
      'alibaba/happy-wan/reference-to-video',
      {
        output: 'video',
        maxProducts: '1',
        deadlineMs: VIDEO_DEADLINE_MS,
        parameters: [
          prompt(true, '25000'),
          { name: 'images', required: false, value: media('image', '50', 10) },
          { name: 'videos', required: false, value: media('video', '10', 100) },
          { name: 'audios', required: false, value: media('voice', '10', 15) },
          seconds('2', '45', false),
          choice('resolution', WAN_RESOLUTIONS),
          choice('aspectRatio', ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16']),
          audio,
        ],
        wire: {
          prompt: { field: 'prompt' },
          images: { field: 'reference_image_urls', media: LIST },
          videos: { field: 'reference_video_urls', media: LIST },
          audios: { field: 'reference_audio_urls', media: LIST },
          durationSeconds: { field: 'duration' },
          resolution: { field: 'resolution' },
          aspectRatio: { field: 'aspect_ratio' },
          audio: { field: 'audio' },
        },
        usage: billed('seconds'),
      },
      "fal.ai queue interface. No call of its own has been made: its two sisters, edit-video and extend-video, are measured on the same interface with media named in the same way. The byte ceiling of a picture is this record's own guard.",
      'every parameter; up to 50 pictures, 10 videos of 2 to 45 seconds and 100 MB, 45 seconds in all, and 10 sounds of 2 to 45 seconds and 15 MB, 45 seconds in all.',
    ),
    revision: '1',
  },
  record(
    'alibaba/happy-wan/edit-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'sourceVideo', required: true, value: media('video', '1', 100) },
        prompt(true, '25000'),
        { name: 'images', required: false, value: media('image', '50', 10) },
        { name: 'videos', required: false, value: media('video', '9', 100) },
        { name: 'audios', required: false, value: media('voice', '10', 15) },
        choice('resolution', WAN_RESOLUTIONS),
        audio,
      ],
      wire: {
        sourceVideo: { field: 'video_url', media: ONE },
        prompt: { field: 'prompt' },
        images: { field: 'reference_image_urls', media: LIST },
        videos: { field: 'reference_video_urls', media: LIST },
        audios: { field: 'reference_audio_urls', media: LIST },
        resolution: { field: 'resolution' },
        audio: { field: 'audio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe P3): a 7.8 second mp4 uploaded to the fal store first and named as video_url, with a prompt to change its background and resolution 480p, completes with one 854x480 mp4 of 7.71 seconds with sound, the background changed and the speech kept; x-fal-billable-units reads 15.58, the seconds in and out at the listed price per second. The byte ceiling is this record's own guard.`,
    'the reference pictures (up to 50), videos (up to 9) and sounds (up to 10), 720p, 1080p, the audio switch and the 25,000 characters of the prompt.',
  ),
  record(
    'alibaba/happy-wan/extend-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'sourceVideo', required: true, value: media('video', '1', 100) },
        prompt(true, '25000'),
        { name: 'videos', required: false, value: media('video', '9', 100) },
        seconds('2', '45', false),
        choice('resolution', WAN_RESOLUTIONS),
        audio,
      ],
      wire: {
        sourceVideo: { field: 'video_url', media: ONE },
        prompt: { field: 'prompt' },
        videos: { field: 'reference_video_urls', media: LIST },
        durationSeconds: { field: 'duration' },
        resolution: { field: 'resolution' },
        audio: { field: 'audio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F7): a 7.8 second mp4 uploaded to the fal store first and named as video_url, with prompt, duration 2, resolution 480p and audio false, completes with one 854x480 mp4 of 2.04 seconds without sound, only the new segment; x-fal-billable-units reads 9.872, the seconds in and out. Without a duration the model picks one. The byte ceiling is this record's own guard.`,
    'up to 9 reference videos, the durations 2 to 45, 720p, 1080p and the 25,000 characters of the prompt.',
  ),
  record(
    'descript/lipsync/v2.5',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'sourceVideo', required: true, value: media('video', '1', 200) },
        { name: 'audios', required: true, value: media('voice', '1', 100) },
        ownParameter('x-syncMode', {
          kind: 'choice',
          values: ['cut_off', 'silence', 'loop', 'bounce', 'remap'],
        }),
      ],
      wire: {
        sourceVideo: { field: 'video_url', media: ONE },
        audios: { field: 'audio_url', media: ONE },
        'x-syncMode': { field: 'sync_mode' },
      },
      fixed: { sync_mode: 'cut_off' },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F10): a 7.8 second mp4 of one speaking face and a 4.6 second MP3 uploaded to the fal store first and named as video_url and audio_url, with sync_mode cut_off, complete with one 1280x720 mp4 of 4.63 seconds with the recording as its sound; x-fal-billable-units reads 4.625 (seconds). cut_off makes the product the shorter of the two; the byte ceilings are this record's own guard under the 2 GiB the schema states.`,
    'the 2 GiB of each input, and the sync modes beside cut_off.',
  ),
  record(
    'bytedance/seed-audio-1.5/video-translation',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'sourceVideo', required: true, value: media('video', '1', 200) },
        { name: 'language', required: true, value: { kind: 'choice', values: DUBBED } },
        wordsParameter('x-subtitles', false),
        ownParameter('x-glossary', { kind: 'pairs', maxLength: '256' }),
        ownParameter('x-dialogueEnhancement', {
          kind: 'choice',
          values: ['off', 'low', 'medium', 'high'],
        }),
      ],
      rules: [{ kind: 'apart', one: ['x-subtitles'], other: ['x-glossary'] }],
      wire: {
        sourceVideo: { field: 'video_url', media: ONE },
        language: { field: 'target_language' },
        'x-subtitles': { field: 'subtitle_url', file: { mediaType: 'text/srt' } },
        'x-glossary': { field: 'glossaries', pairs: ['source', 'target'] },
        'x-dialogueEnhancement': { field: 'dialogue_enhancement' },
      },
      usage: billed('minutes'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe P4): a 7.8 second mp4 of English speech uploaded to the fal store first and named as video_url, with target_language zh, completes with a 1280x720 mp4 of 7.92 seconds speaking Chinese, beside an mp3 of the new speech and two SRT subtitles; the record takes the video. x-fal-billable-units reads 0.13 and the price list names the unit minutes.`,
    "the other languages, the subtitles as a file put in the store, the glossary, the dialogue enhancement, the 4 to 360 seconds and the 200 MB; the ceiling of the subtitles is this record's own, and the 256 characters of each side of a pair are of the schema.",
  ),
  record(
    'bytedance/seed-audio-1.5/video-dubbing',
    {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        { name: 'sourceVideo', required: true, value: media('video', '1', 200) },
        prompt(true, '10000'),
        { name: 'audios', required: false, value: media('voice', '6', 15) },
        speedParameter('0.5', '2'),
        ownParameter('x-pitch', { kind: 'integer', min: '-12', max: '12' }),
        ownParameter('x-volume', { kind: 'decimal', min: '0.5', max: '2' }),
        FORMAT,
      ],
      wire: {
        sourceVideo: { field: 'video_url', media: ONE },
        prompt: { field: 'prompt' },
        audios: { field: 'audio_urls', media: LIST },
        'x-speed': { field: 'speed' },
        'x-pitch': { field: 'pitch' },
        'x-volume': { field: 'volume' },
        'x-format': FORMAT_WIRE,
      },
      fixed: { output_format: 'mp3' },
      usage: billed('minutes'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F8): a 7.8 second mp4 uploaded to the fal store first and named as video_url, with a prompt giving its lines and the voice to say them in, completes with one stereo 44.1 kHz mp3 of 7.84 seconds fitted to the video; x-fal-billable-units reads 0.13 and the price list names the unit minutes.`,
    'the reference sounds (up to 6, 2 to 30 seconds, 15 MB each), the speed, the pitch, the volume, wav, the 200 MB of the video and the 10,000 characters of the prompt.',
  ),
  record(
    'bytedance/seed-audio-1.5/stem-separation',
    {
      output: 'voice',
      maxProducts: '3',
      parameters: [
        { name: 'sourceAudio', required: true, value: media('voice', '1', 90) },
        prompt(false, '10000'),
        FORMAT,
      ],
      wire: {
        sourceAudio: { field: 'audio_url', media: ONE },
        prompt: { field: 'prompt' },
        'x-format': FORMAT_WIRE,
      },
      fixed: { output_format: 'mp3' },
      usage: billed('minutes'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F9): a 45 second song uploaded to the fal store first and named as audio_url completes with three stereo 44.1 kHz mp3 stems of 45.16 seconds each, the voice, the sound effects and the background music, in that order; x-fal-billable-units reads 2.26, the minutes of the three stems.`,
    'the prompt that says which stems to make, wav, the 2 to 360 seconds and the 90 MB.',
  ),
]
