import type { GenerationRecord } from '@omne-harness/pi-ai-transport/family-kit'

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
]
