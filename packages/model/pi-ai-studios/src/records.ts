import {
  VIDEO_DEADLINE_MS,
  notMeasured,
  ownParameter,
  speedParameter,
  wordsParameter,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'
import { ASSEMBLYAI_VOICES, STEP_AUDIO_VOICES } from './voices.ts'

const READ = '2026-12-24'
const SPEECH_LIST = 'https://openrouter.ai/api/v1/audio/speech/models'

export const STUDIOS_VIDEOS_OWNER = '@omne-harness/pi-ai-studios/videos'
export const STUDIOS_SPEECH_OWNER = '@omne-harness/pi-ai-studios/speech'

const MOTION = notMeasured(
  READ,
  'the prompt, which the model list takes as text: that it reaches the motion prompt of the maker, of up to 1,200 characters, is not said; and motion_expressiveness under provider.options.heygen.',
  'https://openrouter.ai/api/v1/videos/models',
  'https://developers.heygen.com/docs/models/avatar-6.md',
)

const avatar = (model: string, evidence: string): GenerationRecord => ({
  name: model,
  revision: '3',
  route: { provider: 'openrouter', model },
  status: 'current',
  generation: {
    output: 'video',
    maxProducts: '1',
    deadlineMs: VIDEO_DEADLINE_MS,
    parameters: [
      {
        name: 'images',
        required: true,
        value: {
          kind: 'media',
          modality: 'image',
          max: '1',
          maxBytes: '10485760',
          mediaTypes: ['image/jpeg'],
        },
      },
      {
        name: 'audios',
        required: true,
        value: {
          kind: 'media',
          modality: 'voice',
          max: '1',
          maxBytes: '10485760',
          mediaTypes: ['audio/mpeg'],
        },
      },
      { name: 'resolution', required: false, value: { kind: 'choice', values: ['1080p', '2K'] } },
      wordsParameter('prompt', false, '1200'),
      ownParameter('x-motionExpressiveness', { kind: 'choice', values: ['default', 'less'] }),
    ],
    wire: {
      images: { field: 'input_references', media: { entry: 'image_url' } },
      audios: {
        field: 'input_references',
        media: { entry: 'audio_url' },
      },
      resolution: { field: 'resolution' },
      prompt: { field: 'prompt' },
      'x-motionExpressiveness': {
        field: 'motion_expressiveness',
        within: ['provider', 'options', 'heygen'],
      },
    },
  },
  profile: { evidence: `${evidence} ${MOTION}` },
})

export const STUDIOS_VIDEOS_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'black-forest-labs/flux-3-1-video',
    revision: '3',
    route: { provider: 'openrouter', model: 'black-forest-labs/flux-3-1-video' },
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
          value: { kind: 'integer', min: '5', max: '20' },
        },
        {
          name: 'resolution',
          required: false,
          value: { kind: 'choice', values: ['720p', '1080p', '2K', '4K'] },
        },
        { name: 'quality', required: false, value: { kind: 'choice', values: ['low', 'high'] } },
        {
          name: 'aspectRatio',
          required: false,
          value: {
            kind: 'choice',
            values: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', '2:1', '9:21'],
          },
        },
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
          name: 'images',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '8',
            maxBytes: '10485760',
            mediaTypes: ['image/jpeg'],
          },
        },
      ],
      rules: [{ kind: 'apart', one: ['firstFrame'], other: ['images'] }],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        resolution: { field: 'resolution' },
        quality: { field: 'quality' },
        aspectRatio: { field: 'aspect_ratio' },
        firstFrame: {
          field: 'frame_images',
          media: { entry: 'image_url', frame: 'first_frame' },
        },
        images: { field: 'input_references', media: { entry: 'image_url' } },
      },
    },
    profile: {
      evidence: `OpenRouter videos interface, measured 2026-12-16 (probes V2, V2b): generate_audio false answers 400 "generate_audio cannot be set to false for this model because it always generates audio", so the record takes no audio switch; prompt, duration 5, resolution 720p, quality low, aspect_ratio 16:9 and a JPEG first_frame as a data address answer 202 and complete with one 1280x704 mp4 of 5.04 seconds with sound that opens on the given image, usage.cost 0.25. The durations 5 to 20, the other resolutions and ratios and quality high are read from the videos model list, not measured. ${notMeasured(READ, "up to 8 reference images as image_url entries of input_references holding data addresses, and that they go with no first frame; the ceiling of the prompt is this record's own, for no source states one.", 'https://openrouter.ai/api/v1/videos/models', 'https://openrouter.ai/docs/api_reference/videos.md', 'https://docs.bfl.ml/flux_3_1/flux31_video_overview.md')} Reference videos and sounds are left out: the interface takes them only at a public https address.`,
    },
  },
  avatar(
    'heygen/heygen-avatar-6',
    'OpenRouter videos interface, measured 2026-12-16 (probe V5): resolution 1080p and input_references with one JPEG image_url and one MP3 audio_url, both data addresses, answer 202; the job completes in 43 seconds with one 1920x1080 mp4 of 7.77 seconds with sound for a 7.87 second recording, the person of the image speaking it; usage.cost 0.776. The recording sets the length; 2K is read from the videos model list, not measured. The audio entry written before the image entry is measured on heygen/heygen-avatar-6-turbo (P1b).',
  ),
  avatar(
    'heygen/heygen-avatar-6-turbo',
    'OpenRouter videos interface, measured 2026-12-16 (probes P1, P1b): resolution 1080p and input_references with one JPEG image_url and one MP3 audio_url, both data addresses, in either order, answer 202 and complete with one 1920x1080 mp4 of 7.77 seconds with sound for a 7.87 second recording; usage.cost 0.388 each. Without the recording the model list says the request is refused (required_input_modalities audio); 2K is read from it, not measured.',
  ),
]

const speech = (
  model: string,
  voices: readonly [string, ...string[]],
  required: boolean,
  maxLength: string,
  evidence: string,
  speed?: ReturnType<typeof speedParameter>,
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
      { name: 'voice', required: false, value: { kind: 'choice', values: voices } },
      ...(speed === undefined ? [] : [speed]),
    ],
    wire: {
      text: { field: 'input' },
      voice: { field: 'voice' },
      ...(speed === undefined ? {} : { 'x-speed': { field: 'speed' } }),
    },
    fixed: { ...(required ? { voice: voices[0] } : {}), response_format: 'mp3' },
  },
  profile: { evidence },
})

export const STUDIOS_SPEECH_RECORDS: readonly GenerationRecord[] = [
  speech(
    'stepfun/stepaudio-3-tts',
    STEP_AUDIO_VOICES,
    true,
    '1000',
    `OpenRouter speech interface, upstream StepFun, measured 2026-12-16 (probes S5a, S5b): without voice the request answers 400 "An explicit voice is required for this TTS provider."; with voice lively-girl and response_format mp3 it answers 200 in 1.3 seconds with audio/mpeg, mono 24 kHz, 3.1 seconds; total_cost 0.000686. ${notMeasured(READ, 'the 6 other voices, the speed and the 1,000 characters of the text.', SPEECH_LIST)}`,
    speedParameter('0.5', '2'),
  ),
  speech(
    'assemblyai/assemblyai-tts-1-1',
    ASSEMBLYAI_VOICES,
    false,
    '5000',
    `OpenRouter speech interface, upstream AssemblyAI, measured 2026-12-16 (probes S6a, S6b): input and response_format mp3 answer 200 in under a second with audio/mpeg, mono 24 kHz, about 3.4 to 4.0 seconds, with and without voice aai-audrey; total_cost 0.000735 each. ${notMeasured(READ, 'the 40 other voices and the 5,000 characters of the text.', SPEECH_LIST)}`,
  ),
  {
    name: 'fish-audio/s3-pro',
    revision: '2',
    route: { provider: 'openrouter', model: 'fish-audio/s3-pro' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        wordsParameter('text', true),
        {
          name: 'audios',
          required: false,
          value: {
            kind: 'media',
            modality: 'voice',
            max: '1',
            maxBytes: '15728640',
            mediaTypes: ['audio/mpeg'],
          },
        },
        wordsParameter('x-instructions', false),
        speedParameter('0.5', '2'),
      ],
      wire: {
        text: { field: 'input' },
        audios: {
          field: 'input_references',
          media: { entry: 'input_audio' },
        },
        'x-instructions': { field: 'instructions' },
        'x-speed': { field: 'speed' },
      },
      fixed: { response_format: 'mp3' },
    },
    profile: {
      evidence:
        "OpenRouter speech interface, upstream Fish Audio, measured 2026-12-16 (probes S7a, P2e, P2f): input and response_format mp3 without voice answer 200 in 0.7 seconds with audio/mpeg of 3.0 seconds, total_cost 0.000735; with one input_audio part holding a 7.9 second MP3 as a data address, with or without a text part holding its transcript, it answers 200 in about a second with 4.6 and 5.1 seconds of audio whose transcription is the input, total_cost 0.00129 each. One part and the 15 MiB are read from the speech guide and the model list, not measured; whether the voice matches the recording is not measured. Instructions and a speed are of the speech model list, read 2026-12-24, not measured. The ceilings of the text and the instructions are this record's own: the list states none.",
    },
  },
]
