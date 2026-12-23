import {
  documented,
  measured,
  type GenerationGuides,
} from '@omne-harness/pi-ai-transport/family-kit'

const READ = '2026-12-24'
const guide = documented('https://developers.openai.com/api/docs/guides/image-generation.md', READ)
const list = documented(
  'https://openrouter.ai/api/v1/images/models/openai/gpt-image-2.6-flare/endpoints',
  READ,
)

export const OPENAI_IMAGE_GUIDES: GenerationGuides = {
  'openai/gpt-image-2.6-flare': {
    tasks: [
      {
        task: 'text-to-image',
        parameters: {
          prompt: 'a red bicycle against a white wall, soft morning light',
          quality: 'low',
          aspectRatio: '1:1',
        },
      },
      {
        task: 'edit-image',
        parameters: {
          prompt:
            'In the first image, make the wall blue and put the hat of the second image on the saddle. Keep everything else.',
          quality: 'low',
          images: 2,
        },
      },
    ],
    media: {
      images: [
        guide(
          'The picture to edit first, then what to take from. No wording to name them by is laid down; say "the first image".',
        ),
      ],
    },
    leftOut: [guide('Without quality it is auto: the model picks it, and with it the price.')],
    prompt: [],
    pitfalls: [
      guide(
        'low is for drafts; compare the higher ones for a final picture, for they take longer and cost more.',
      ),
      guide('An edit may change what the prompt does not name: say what stays.'),
      list(
        'A picture without a background (background) and showing by marks what to change (markup) exist upstream; neither is offered here yet.',
      ),
    ],
    cost: [
      list('0.00003 USD a token of picture made, 0.000008 a token of picture given.'),
      measured(
        '2026-12-02',
        'low at 1:1 cost 0.025 USD; each picture given added about 0.008. An edit took 7 seconds.',
      ),
    ],
    notFound: ['How the maker wants a prompt written, and how much of a long one it heeds.'],
    notMeasured: [
      list(
        'count, the qualities past low and the ratios beside 1:1 are of the public list; no call has tried them.',
      ),
    ],
  },
}
