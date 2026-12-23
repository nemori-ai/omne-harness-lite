import {
  SEED_PARAMETER,
  VIDEO_DEADLINE_MS,
  notMeasured,
  ownParameter,
  wordsParameter,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'

export const GOOGLE_VIDEO_OWNER = '@omne-harness/pi-ai-google-video'

const frame = {
  kind: 'media',
  modality: 'image',
  max: '1',
  maxBytes: '10485760',
  mediaTypes: ['image/png', 'image/jpeg'],
} as const

/** The video records of the family: the one model the release serves on the videos interface. */
export const GOOGLE_VIDEO_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'google/veo-3.1-lite',
    revision: '3',
    route: { provider: 'openrouter', model: 'google/veo-3.1-lite' },
    status: 'current',
    generation: {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        wordsParameter('prompt', true),
        wordsParameter('negativePrompt', false),
        {
          name: 'durationSeconds',
          required: true,
          value: { kind: 'choice', values: ['4', '6', '8'] },
        },
        {
          name: 'resolution',
          required: false,
          value: { kind: 'choice', values: ['720p', '1080p'] },
        },
        {
          name: 'aspectRatio',
          required: false,
          value: { kind: 'choice', values: ['16:9', '9:16'] },
        },
        { name: 'audio', required: false, value: { kind: 'switch' } },
        { name: 'firstFrame', required: false, value: frame },
        { name: 'lastFrame', required: false, value: frame },
        SEED_PARAMETER,
        ownParameter('x-rewritePrompt', { kind: 'switch' }),
      ],
      rules: [
        { kind: 'needs', given: 'lastFrame', also: 'firstFrame' },
        { kind: 'when', given: 'resolution', is: '1080p', limits: 'durationSeconds', among: ['8'] },
      ],
      wire: {
        prompt: { field: 'prompt' },
        negativePrompt: {
          field: 'negativePrompt',
          within: ['provider', 'options', 'google-vertex', 'parameters'],
        },
        durationSeconds: { field: 'duration', numeric: true },
        resolution: { field: 'resolution' },
        audio: { field: 'generate_audio' },
        aspectRatio: { field: 'aspect_ratio' },
        firstFrame: {
          field: 'frame_images',
          media: { entry: 'image_url', frame: 'first_frame' },
        },
        lastFrame: {
          field: 'frame_images',
          media: { entry: 'image_url', frame: 'last_frame' },
        },
        seed: { field: 'seed' },
        'x-rewritePrompt': {
          field: 'enhancePrompt',
          within: ['provider', 'options', 'google-vertex', 'parameters'],
        },
      },
    },
    profile: {
      evidence: `OpenRouter videos interface, measured 2026-12-02 (probes OC, OD, OH, OG): the submission answers 202 with id and polling_url; the status goes pending, in_progress, completed; the finished answer names unsigned_urls and urls and its usage.cost (0.12 for 4 seconds at 720p without sound); a cancel answers 404 and the job goes on, and an unknown job answers 404. ${notMeasured('2026-12-24', "1080p, the ratios, the first and the last frame as frame_images entries holding data addresses, the negative prompt and enhancePrompt under provider.options.google-vertex.parameters, and the seed; the ceilings of the words and the range of the seed are this record's own. That a last frame needs a first one and that 1080p lasts 8 seconds is of the guide of the maker for this model on its own interface.", 'https://ai.google.dev/gemini-api/docs/veo', 'https://openrouter.ai/api/v1/videos/models', 'https://openrouter.ai/docs/cookbook/video-generation/provider-specific-video-options.md')}`,
    },
  },
]
