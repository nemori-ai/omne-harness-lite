import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  defineGenerationFamily,
  officialGenerationProfilesOf,
  type GenerationRecord,
} from '@omne-harness/pi-ai-transport/family-kit'

export const OPENAI_IMAGES_OWNER = '@omne-harness/pi-ai-openai/images'

export const OPENAI_IMAGES_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'openai/gpt-image-2.6-flare',
    revision: '1',
    route: { provider: 'openrouter', model: 'openai/gpt-image-2.6-flare' },
    status: 'current',
    generation: {
      output: 'image',
      maxProducts: '1',
      parameters: [
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '32000' } },
        {
          name: 'quality',
          required: false,
          value: { kind: 'choice', values: ['low', 'medium', 'high'] },
        },
        {
          name: 'aspectRatio',
          required: false,
          value: { kind: 'choice', values: ['1:1', '2:3', '3:2'] },
        },
      ],
      wire: {
        prompt: { field: 'prompt' },
        quality: { field: 'quality' },
        aspectRatio: { field: 'aspect_ratio' },
      },
    },
    profile: {
      evidence:
        'OpenRouter images interface, measured 2026-12-02 (OI, OJ): prompt, quality low and aspect_ratio 1:1 gave one PNG; with stream true the image comes whole in one image_generation.completed event, base64 with its media type and usage (824 image tokens, cost 0.024795), then [DONE]; the response header x-generation-id names the request.',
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
