import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  defineGenerationFamily,
  notMeasured,
  officialGenerationProfilesOf,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'

export const OPENAI_IMAGES_OWNER = '@omne-harness/pi-ai-openai/images'

export const OPENAI_IMAGES_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'openai/gpt-image-2.6-flare',
    revision: '3',
    route: { provider: 'openrouter', model: 'openai/gpt-image-2.6-flare' },
    status: 'current',
    generation: {
      output: 'image',
      maxProducts: '10',
      parameters: [
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '32000' } },
        {
          name: 'quality',
          required: false,
          value: { kind: 'choice', values: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] },
        },
        {
          name: 'aspectRatio',
          required: false,
          value: {
            kind: 'choice',
            values: [
              '1:1',
              '3:2',
              '2:3',
              '4:3',
              '3:4',
              '16:9',
              '9:16',
              '21:9',
              'auto',
              '4:5',
              '5:4',
              '2:1',
              '1:2',
              '3:1',
              '1:3',
            ],
          },
        },
        { name: 'count', required: false, value: { kind: 'integer', min: '1', max: '10' } },
        {
          name: 'images',
          required: false,
          value: {
            kind: 'media',
            modality: 'image',
            max: '16',
            maxBytes: '10485760',
            mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
          },
        },
      ],
      wire: {
        prompt: { field: 'prompt' },
        quality: { field: 'quality' },
        aspectRatio: { field: 'aspect_ratio' },
        count: { field: 'n', framing: 'whole' },
        images: {
          field: 'input_references',
          media: { entry: 'image_url' },
          framing: 'whole',
        },
      },
    },
    profile: {
      evidence: `OpenRouter images interface, measured 2026-12-02 (OI, OJ): prompt, quality low and aspect_ratio 1:1 gave one PNG; with stream true the image comes whole in one image_generation.completed event, base64 with its media type and usage (824 image tokens, cost 0.024795), then [DONE]; the response header x-generation-id names the request. Measured 2026-12-08 (G1–G4): with input_references a stream is refused at once with 400 "Streaming is not supported for image-to-image (edit) requests", so a request that gives images is sent without stream and answers one whole JSON like the stream-less form; one PNG reference took 7.3 seconds at cost 0.033087, two JPEGs (512 and 2560 by 1720) 0.045179, one WebP 0.033087, and the output kept the composition of the input; a broken data address answers 400 Invalid image data. The 16 images and the 10 MiB each are read from the images model list and kept as this record's own guard, not measured. ${notMeasured('2026-12-24', 'the ratios beside 1:1, the qualities beside low, and n up to 10; a request for several images is sent without a stream, for the documents describe one completed event of a stream and a data list of a whole answer.', 'https://openrouter.ai/api/v1/images/models/openai/gpt-image-2.6-flare/endpoints', 'https://openrouter.ai/docs/guides/overview/multimodal/image-generation.md')}`,
    },
  },
]

export function createOpenAiImagesFamily(): PiFamily<PiGenerationBinding> {
  return defineGenerationFamily({
    owner: OPENAI_IMAGES_OWNER,
    endpoint: 'images',
    records: OPENAI_IMAGES_RECORDS,
  })
}

/** The official generation profiles of OpenAI's image models, through OpenRouter. */
export function officialOpenAiImagesProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return officialGenerationProfilesOf(OPENAI_IMAGES_OWNER, OPENAI_IMAGES_RECORDS, input)
}
