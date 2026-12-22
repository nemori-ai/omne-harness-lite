import { VIDEO_DEADLINE_MS, type GenerationRecord } from '@omne-harness/pi-ai-transport/family-kit'

export const GOOGLE_VIDEO_OWNER = '@omne-harness/pi-ai-google-video'

/** The video records of the family: the one model the release serves on the videos interface. */
export const GOOGLE_VIDEO_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'google/veo-3.1-lite',
    revision: '2',
    route: { provider: 'openrouter', model: 'google/veo-3.1-lite' },
    status: 'current',
    generation: {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
        {
          name: 'durationSeconds',
          required: true,
          value: { kind: 'choice', values: ['4', '6', '8'] },
        },
        { name: 'resolution', required: false, value: { kind: 'choice', values: ['720p'] } },
        { name: 'audio', required: false, value: { kind: 'switch' } },
      ],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration', numeric: true },
        resolution: { field: 'resolution' },
        audio: { field: 'generate_audio' },
      },
    },
    profile: {
      evidence:
        'OpenRouter videos interface, measured 2026-12-02 (probes OC, OD, OH, OG): the submission answers 202 with id and polling_url; the status goes pending, in_progress, completed; the finished answer names unsigned_urls and urls and its usage.cost (0.12 for 4 seconds at 720p without sound); a cancel answers 404 and the job goes on, and an unknown job answers 404.',
    },
  },
]
