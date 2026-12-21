import { VIDEO_DEADLINE_MS, type GenerationRecord } from '@omne-harness/pi-ai-transport/family-kit'
import { FAL_MEDIA_RECORDS } from './media-records.ts'

export const FAL_OWNER = '@omne-harness/pi-ai-fal'

export const FAL_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'fal-ai/flux/schnell',
    revision: '1',
    route: { provider: 'fal', model: 'fal-ai/flux/schnell' },
    status: 'current',
    generation: {
      output: 'image',
      maxProducts: '1',
      parameters: [
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
        {
          name: 'aspectRatio',
          required: false,
          value: { kind: 'choice', values: ['1:1', '3:4', '4:3', '9:16', '16:9'] },
        },
      ],
      wire: {
        prompt: { field: 'prompt' },
        aspectRatio: {
          field: 'image_size',
          values: {
            '1:1': 'square',
            '3:4': 'portrait_4_3',
            '4:3': 'landscape_4_3',
            '9:16': 'portrait_16_9',
            '16:9': 'landscape_16_9',
          },
        },
      },
      usage: { header: 'x-fal-billable-units', unit: 'megapixel' },
    },
    profile: {
      evidence:
        'fal.ai queue interface, measured 2026-12-02 (probes A, C, E): the submission answers 200 with request_id, status and the status, response and cancel addresses; the result carries the images and the response header x-fal-billable-units; invalid parameters surface only when the result is taken (422); a cancelled request ends COMPLETED with error_type client_cancelled and its result answers 499.',
    },
  },
  {
    name: 'fal-ai/ltx-video',
    revision: '2',
    route: { provider: 'fal', model: 'fal-ai/ltx-video' },
    status: 'current',
    generation: {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [{ name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } }],
      wire: { prompt: { field: 'prompt' } },
    },
    profile: {
      evidence:
        'fal.ai queue interface, measured 2026-12-02 (probes A, C, E): the submission answers 200 with request_id, status and the status, response and cancel addresses; this model is the cheapest text-to-video one by the piece (0.02 a video, price read from the catalog); measured 2026-12-04 (probe ltx-video): the job goes IN_QUEUE, IN_PROGRESS, COMPLETED in about 30 seconds, the result names its video as { url, content_type: video/mp4, file_name, file_size } and reports no billable units header, so its usage and cost stay unknown.',
    },
  },
  {
    name: 'fal-ai/kokoro/american-english',
    revision: '1',
    route: { provider: 'fal', model: 'fal-ai/kokoro/american-english' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [{ name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } }],
      wire: { prompt: { field: 'prompt' } },
      usage: { header: 'x-fal-billable-units', unit: '1k-characters' },
    },
    profile: {
      evidence:
        'fal.ai queue interface, measured 2026-12-02 (probe F-speech): a submission with prompt answers 200 with request_id and the status, response and cancel addresses; the result names its speech as { url, content_type: audio/wav, file_name, file_size: null } and the response header x-fal-billable-units reads 1; the catalog prices it by the thousand characters.',
    },
  },
  {
    name: 'fal-ai/minimax-music/v2.6',
    revision: '1',
    route: { provider: 'fal', model: 'fal-ai/minimax-music/v2.6' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [{ name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } }],
      wire: { prompt: { field: 'prompt' } },
      fixed: { is_instrumental: true },
      usage: { header: 'x-fal-billable-units', unit: 'tracks' },
    },
    profile: {
      evidence:
        'fal.ai queue interface, measured 2026-12-02 (probe G-music): a submission with prompt and is_instrumental took 184 seconds; the result names its music as { url, content_type: audio/mpeg, file_name: output.mp3, file_size: 5367735 } and the response header x-fal-billable-units reads 1. The catalog prices it by the track; the response header names no unit string, so the record labels the unit tracks.',
    },
  },
  ...FAL_MEDIA_RECORDS,
]
