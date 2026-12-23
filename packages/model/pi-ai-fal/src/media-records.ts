import { VIDEO_DEADLINE_MS, type GenerationRecord } from '@omne-harness/pi-ai-transport/family-kit'

// Every medium these models take is put in fal's store first; the request names the address it gives.
type Types = readonly [string, ...string[]]
const IMAGES: Types = ['image/jpeg', 'image/png', 'image/webp']
const VIDEOS: Types = ['video/mp4', 'video/quicktime']
const SOUNDS: Types = ['audio/mpeg', 'audio/wav']
const uploaded = (mediaTypes: Types, single?: true) =>
  ({
    mediaTypes,
    entry: 'address',
    delivery: 'upload',
    ...(single === undefined ? {} : { single }),
  }) as const
const media = (modality: 'image' | 'video' | 'voice', max: string, mebibytes: number) =>
  ({ kind: 'media', modality, max, maxBytes: String(mebibytes * 1_048_576) }) as const
const prompt = (required: boolean) =>
  ({ name: 'prompt', required, value: { kind: 'text', maxLength: '2000' } }) as const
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
): GenerationRecord => ({
  name: model,
  revision: generation.deadlineMs === undefined ? '1' : '2',
  route: { provider: 'fal', model },
  status: 'current',
  generation,
  profile: { evidence },
})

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

const SCHEMA = 'read from the model schema, not measured'

export const FAL_MEDIA_RECORDS: readonly GenerationRecord[] = [
  record(
    'kling/v4.5-preview/text-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(true),
        seconds('3', '45'),
        choice('resolution', KLING_RESOLUTIONS),
        choice('aspectRatio', ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']),
      ],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        resolution: { field: 'resolution' },
        aspectRatio: { field: 'aspect_ratio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F1): prompt, duration 3, resolution 480p and aspect_ratio 16:9 complete with one 848x480 mp4 of 3.04 seconds with sound; x-fal-billable-units reads 0.7462 and the price list names the unit seconds. Without a duration the model picks one from the prompt, up to 30 seconds, so the record asks for it. The durations 3 to 45, 1080p and the other ratios are ${SCHEMA}.`,
  ),
  record(
    'kling/v4.5-preview/image-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(false),
        { name: 'firstFrame', required: true, value: media('image', '1', 10) },
        { name: 'lastFrame', required: false, value: media('image', '1', 10) },
        seconds('3', '45'),
        choice('resolution', KLING_RESOLUTIONS),
      ],
      wire: {
        prompt: { field: 'prompt' },
        firstFrame: { field: 'start_image_url', media: uploaded(IMAGES, true) },
        lastFrame: { field: 'end_image_url', media: uploaded(IMAGES, true) },
        durationSeconds: { field: 'duration' },
        resolution: { field: 'resolution' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F2): a JPEG uploaded to the fal store first and named as start_image_url and end_image_url, with prompt, duration 3 and resolution 480p, completes with one 848x480 mp4 of 3.04 seconds with sound that opens on the image; x-fal-billable-units reads 0.7462 (seconds). The durations 3 to 45 and 1080p are ${SCHEMA}.`,
  ),
  record(
    'pixverse/v7/text-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(true),
        seconds('3', '60'),
        choice('resolution', PIXVERSE_RESOLUTIONS),
        choice('aspectRatio', PIXVERSE_RATIOS),
        audio,
      ],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        resolution: PIXVERSE_WIRE,
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio_switch' },
      },
      usage: billed('units'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F3): prompt, duration 3 and resolution 480p complete with one 854x480 mp4 of 3.04 seconds without sound; x-fal-billable-units reads 24 and the price list names the unit units. The durations 3 to 60, the other resolutions, the ratios and generate_audio_switch are ${SCHEMA}.`,
  ),
  record(
    'pixverse/v7/image-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(false),
        { name: 'firstFrame', required: true, value: media('image', '1', 10) },
        seconds('3', '60'),
        choice('resolution', PIXVERSE_RESOLUTIONS),
        audio,
      ],
      wire: {
        prompt: { field: 'prompt' },
        firstFrame: { field: 'image_url', media: uploaded(IMAGES, true) },
        durationSeconds: { field: 'duration' },
        resolution: PIXVERSE_WIRE,
        audio: { field: 'generate_audio_switch' },
      },
      usage: billed('units'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F4): a JPEG uploaded to the fal store first and named as image_url, with prompt, duration 3 and resolution 480p, completes with one 854x480 mp4 of 3.04 seconds without sound; x-fal-billable-units reads 24 (units). The image sets the ratio; the durations 3 to 60, the other resolutions and generate_audio_switch are ${SCHEMA}.`,
  ),
  record(
    'sand-ai/magi-2/text-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [prompt(true), seconds('4', '30'), choice('aspectRatio', MAGI_RATIOS), audio],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F5): prompt, duration 4 and generate_audio false complete with one 1920x1080 mp4 of 4.24 seconds without sound; x-fal-billable-units reads 4 and the price list names the unit seconds. The durations 4 to 30 and the ratios are ${SCHEMA}; sound is on unless asked off.`,
  ),
  record(
    'sand-ai/magi-2/image-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(false),
        { name: 'firstFrame', required: true, value: media('image', '1', 10) },
        { name: 'lastFrame', required: false, value: media('image', '1', 10) },
        seconds('4', '30'),
        choice('aspectRatio', MAGI_RATIOS),
        audio,
      ],
      wire: {
        prompt: { field: 'prompt' },
        firstFrame: { field: 'image_url', media: uploaded(IMAGES, true) },
        lastFrame: { field: 'end_image_url', media: uploaded(IMAGES, true) },
        durationSeconds: { field: 'duration' },
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F6): a JPEG uploaded to the fal store first and named as image_url and end_image_url, with prompt, duration 4 and generate_audio false, completes with one 1920x1080 mp4 of 4.24 seconds without sound; x-fal-billable-units reads 4 (seconds). The durations 4 to 30 and the ratios are ${SCHEMA}.`,
  ),
  record(
    'sand-ai/magi-2/reference-to-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        prompt(true),
        { name: 'images', required: false, value: media('image', '10', 10) },
        { name: 'videos', required: false, value: media('video', '5', 100) },
        { name: 'audios', required: false, value: media('voice', '5', 15) },
        seconds('4', '30'),
        choice('aspectRatio', MAGI_RATIOS),
        audio,
      ],
      wire: {
        prompt: { field: 'prompt' },
        images: { field: 'reference_image_urls', media: uploaded(IMAGES) },
        videos: { field: 'reference_video_urls', media: uploaded(VIDEOS) },
        audios: { field: 'reference_audio_urls', media: uploaded(SOUNDS) },
        durationSeconds: { field: 'duration' },
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe P5): one JPEG and one 7.9 second MP3 uploaded to the fal store first and named in reference_image_urls and reference_audio_urls, with prompt, duration 4, aspect_ratio 16:9 and generate_audio true, complete with one 1920x1080 mp4 of 4.24 seconds with sound, the person of the image speaking; x-fal-billable-units reads 4 (seconds). The reference videos, the counts (10 images, 5 videos, 5 sounds of 2 to 30 seconds) and the durations 4 to 30 are ${SCHEMA}; the byte ceilings of videos and sounds are this record's own guard.`,
  ),
  record(
    'alibaba/happy-wan/edit-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'videos', required: true, value: media('video', '1', 100) },
        prompt(true),
        choice('resolution', WAN_RESOLUTIONS),
        audio,
      ],
      wire: {
        videos: { field: 'video_url', media: uploaded(VIDEOS, true) },
        prompt: { field: 'prompt' },
        resolution: { field: 'resolution' },
        audio: { field: 'audio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe P3): a 7.8 second mp4 uploaded to the fal store first and named as video_url, with a prompt to change its background and resolution 480p, completes with one 854x480 mp4 of 7.71 seconds with sound, the background changed and the speech kept; x-fal-billable-units reads 15.58, the seconds in and out at the listed price per second. 720p, 1080p and the audio switch are ${SCHEMA}; the byte ceiling is this record's own guard.`,
  ),
  record(
    'alibaba/happy-wan/extend-video',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'videos', required: true, value: media('video', '1', 100) },
        prompt(true),
        seconds('2', '15', false),
        choice('resolution', WAN_RESOLUTIONS),
        audio,
      ],
      wire: {
        videos: { field: 'video_url', media: uploaded(VIDEOS, true) },
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        resolution: { field: 'resolution' },
        audio: { field: 'audio' },
      },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F7): a 7.8 second mp4 uploaded to the fal store first and named as video_url, with prompt, duration 2, resolution 480p and audio false, completes with one 854x480 mp4 of 2.04 seconds without sound, only the new segment; x-fal-billable-units reads 9.872, the seconds in and out. Without a duration the model picks one; the schema states no range, so 2 to 15 is this record's own guard, as is the byte ceiling. 720p and 1080p are ${SCHEMA}.`,
  ),
  record(
    'descript/lipsync/v2.5',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'videos', required: true, value: media('video', '1', 200) },
        { name: 'audios', required: true, value: media('voice', '1', 100) },
      ],
      wire: {
        videos: { field: 'video_url', media: uploaded(VIDEOS, true) },
        audios: { field: 'audio_url', media: uploaded(SOUNDS, true) },
      },
      fixed: { sync_mode: 'cut_off' },
      usage: billed('seconds'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F10): a 7.8 second mp4 of one speaking face and a 4.6 second MP3 uploaded to the fal store first and named as video_url and audio_url, with sync_mode cut_off, complete with one 1280x720 mp4 of 4.63 seconds with the recording as its sound; x-fal-billable-units reads 4.625 (seconds). cut_off makes the product the shorter of the two; the byte ceilings are this record's own guard under the 2 GiB the schema states.`,
  ),
  record(
    'bytedance/seed-audio-1.5/video-translation',
    {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'videos', required: true, value: media('video', '1', 200) },
        { name: 'language', required: true, value: { kind: 'choice', values: DUBBED } },
      ],
      wire: {
        videos: { field: 'video_url', media: uploaded(VIDEOS, true) },
        language: { field: 'target_language' },
      },
      usage: billed('minutes'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe P4): a 7.8 second mp4 of English speech uploaded to the fal store first and named as video_url, with target_language zh, completes with a 1280x720 mp4 of 7.92 seconds speaking Chinese, beside an mp3 of the new speech and two SRT subtitles; the record takes the video. x-fal-billable-units reads 0.13 and the price list names the unit minutes. The other languages, the 4 to 360 seconds and the 200 MB are ${SCHEMA}.`,
  ),
  record(
    'bytedance/seed-audio-1.5/video-dubbing',
    {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        { name: 'videos', required: true, value: media('video', '1', 200) },
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '4096' } },
        { name: 'audios', required: false, value: media('voice', '6', 15) },
      ],
      wire: {
        videos: { field: 'video_url', media: uploaded(VIDEOS, true) },
        prompt: { field: 'prompt' },
        audios: { field: 'audio_urls', media: uploaded(SOUNDS) },
      },
      fixed: { output_format: 'mp3' },
      usage: billed('minutes'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F8): a 7.8 second mp4 uploaded to the fal store first and named as video_url, with a prompt giving its lines and the voice to say them in, completes with one stereo 44.1 kHz mp3 of 7.84 seconds fitted to the video; x-fal-billable-units reads 0.13 and the price list names the unit minutes. The reference sounds (up to 6, 2 to 30 seconds, 15 MB each) and the 200 MB of the video are ${SCHEMA}; the length of the prompt is this record's own guard.`,
  ),
  record(
    'bytedance/seed-audio-1.5/stem-separation',
    {
      output: 'voice',
      maxProducts: '3',
      parameters: [{ name: 'audios', required: true, value: media('voice', '1', 90) }],
      wire: { audios: { field: 'audio_url', media: uploaded(SOUNDS, true) } },
      fixed: { output_format: 'mp3' },
      usage: billed('minutes'),
    },
    `fal.ai queue interface, measured 2026-12-16 (probe F9): a 45 second song uploaded to the fal store first and named as audio_url completes with three stereo 44.1 kHz mp3 stems of 45.16 seconds each, the voice, the sound effects and the background music, in that order; x-fal-billable-units reads 2.26, the minutes of the three stems. The 2 to 360 seconds and the 90 MB are ${SCHEMA}.`,
  ),
]
