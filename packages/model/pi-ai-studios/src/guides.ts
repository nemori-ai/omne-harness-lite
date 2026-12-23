import type { GenerationNote } from '@omne-harness/model-contract'
import {
  NO_LENGTH,
  documented,
  measured,
  type GenerationGuides,
} from '@omne-harness/pi-ai-transport/family-kit'

const READ = '2026-12-24'
const flux = documented('https://docs.bfl.ml/guides/prompting_video_omni_reference.md', READ)
const fluxLimits = documented('https://docs.bfl.ml/flux_3_1/flux31_video_overview.md', READ)
const videos = documented('https://openrouter.ai/api/v1/videos/models', READ)
const heygen = documented('https://developers.heygen.com/docs/models/avatar-6.md', READ)
const speech = documented('https://openrouter.ai/api/v1/audio/speech/models', READ)
const aai = documented('https://www.assemblyai.com/docs/tts/prompting-guide.md', READ)
const fish = documented('https://docs.fish.audio/developer-guide/core-features/emotions.md', READ)

const avatar = (cost: readonly GenerationNote[]) =>
  ({
    tasks: [{ task: 'talking-picture', parameters: { images: 1, audios: 1, resolution: '1080p' } }],
    media: {
      images: [
        heygen(
          'One photo of the person who speaks, used with their leave; its shape sets the shape of the film.',
        ),
      ],
      audios: [
        heygen('The speech they perform, word for word: the film lasts as long as it does.'),
      ],
    },
    own: {
      'x-motionExpressiveness': [
        heygen('less gives fewer, smaller gestures and a calmer face; prompt goes before it.'),
      ],
    },
    leftOut: [heygen('Without resolution the film is 1080p.')],
    prompt: [
      heygen(
        'Gestures, face, posture and camera, not what is said: "small, natural hand gestures, a warm smile".',
      ),
    ],
    pitfalls: [
      videos(
        'prompt holds no words to speak: for a script, make the recording first with a model that speaks, then give it as audios.',
      ),
      heygen(
        'A film of the person to move like exists upstream; it is taken only at a public address, which this host does not give.',
      ),
    ],
    cost,
    notMeasured: [
      videos(
        '2K, prompt and x-motionExpressiveness are of the public lists; no call has tried them, and that prompt reaches the motion of the maker is not said.',
      ),
    ],
  }) as const

const router = documented('https://openrouter.ai/docs/guides/overview/multimodal/tts.md', READ)
const TEXT = 'The last train leaves at nine.'

export const STUDIOS_GUIDES: GenerationGuides = {
  'black-forest-labs/flux-3-1-video': {
    tasks: [
      {
        task: 'text-to-video',
        parameters: {
          prompt:
            'Single continuous shot, no cuts: a paper boat drifts across a rain puddle, soft rain.',
          durationSeconds: 5,
          resolution: '720p',
          quality: 'low',
          aspectRatio: '16:9',
        },
      },
      {
        task: 'frames-to-video',
        parameters: {
          prompt: 'The boat turns slowly.',
          durationSeconds: 5,
          resolution: '720p',
          quality: 'low',
          firstFrame: 1,
        },
      },
      {
        task: 'references-to-video',
        parameters: {
          prompt:
            'Image 1 is the fox. Image 2 is the workshop desk. The fox from image 1 leaps across the desk of image 2.',
          durationSeconds: 5,
          resolution: '720p',
          quality: 'low',
          images: 2,
        },
      },
    ],
    media: {
      firstFrame: [fluxLimits('The film opens on it. There is no last frame.')],
      images: [
        flux(
          'Subjects, places or products, one subject a picture. The prompt names them image 1, image 2 in the order given, without @, and gives each a role.',
        ),
      ],
    },
    leftOut: [
      videos('Without quality it is high, the dearer one.'),
      fluxLimits('Without resolution it is 720p. Sound is always made and cannot be turned off.'),
    ],
    prompt: [
      flux(
        'Shots by time with the word cut: "0–3 s: … cut 3–6 s: …", or "Single continuous shot, no cuts."',
      ),
      flux(
        'Speech in quotes, at most about 12 words a turn and 2 words a second; say who speaks first.',
      ),
    ],
    pitfalls: [
      videos(
        'No reference film or recording here, though the model takes them: the interface wants them at a public address.',
      ),
    ],
    cost: [
      videos(
        'Quality low: 0.075 USD a second at 720p, 0.15 at 1080p, 0.195 at 2K, 0.293 at 4K; high adds 0.015; images add 0.0075 to 0.0225.',
      ),
    ],
    notMeasured: [
      videos(
        'images, high, the sizes past 720p, the lengths past 5 seconds and the ratios beside 16:9 are of the public list; no call has tried them.',
      ),
    ],
    notFound: [NO_LENGTH],
  },
  'heygen/heygen-avatar-6': avatar([
    videos('0.10 USD a second at 1080p, 0.145 at 2K.'),
    measured('2026-12-16', '7.8 seconds took 43 seconds.'),
  ]),
  'heygen/heygen-avatar-6-turbo': avatar([
    videos('0.05 USD a second at 1080p, 0.0875 at 2K: half the price of heygen/heygen-avatar-6.'),
  ]),
  'stepfun/stepaudio-3-tts': {
    tasks: [{ task: 'speak', parameters: { text: TEXT, voice: 'lively-girl' } }],
    media: {},
    leftOut: [measured('2026-12-16', 'Without voice, lively-girl reads it.')],
    prompt: [speech('text is read aloud as it is written; English, Chinese and Japanese.')],
    own: { 'x-speed': [router('1 when left out.')] },
    pitfalls: [],
    cost: [
      speech('0.000014 USD a character.'),
      measured('2026-12-16', '3.1 seconds of speech took 1.3 seconds.'),
    ],
    notMeasured: [
      speech(
        'The voices beside lively-girl and x-speed are of the public list; no call has tried them.',
      ),
    ],
  },
  'assemblyai/assemblyai-tts-1-1': {
    tasks: [{ task: 'speak', parameters: { text: TEXT, voice: 'aai-audrey' } }],
    media: {},
    leftOut: [measured('2026-12-16', 'Without voice the provider picks one.')],
    prompt: [
      speech('Any voice speaks any of 25 languages.'),
      aai(
        'Punctuation is the direction: ! for force, commas or … for a short pause, a WORD in capitals for stress, "uh," for a filler. Write numbers and dates as usual.',
      ),
    ],
    pitfalls: [aai('Text without punctuation is not split into the sentences you expect.')],
    cost: [
      speech('0.000015 USD a character.'),
      measured('2026-12-16', '4 seconds of speech took under a second.'),
    ],
    notMeasured: [
      speech('The voices beside aai-audrey are of the public list; no call has tried them.'),
    ],
  },
  'fish-audio/s3-pro': {
    tasks: [
      { task: 'speak', parameters: { text: `[calm] ${TEXT}` } },
      { task: 'clone-voice', parameters: { text: `[calm] ${TEXT}`, audios: 1 } },
    ],
    media: { audios: [speech('One recording of the voice to speak in.')] },
    own: {
      'x-instructions': [
        router('How the whole text is said; it goes before it as a direction in brackets does.'),
      ],
      'x-speed': [router('1 when left out.')],
    },
    leftOut: [measured('2026-12-16', 'Without audios the provider picks a voice.')],
    prompt: [
      fish(
        'Directions go in square brackets before the words: [happy], [whispering], [sad]; they are not read aloud.',
      ),
    ],
    pitfalls: [
      measured(
        '2026-12-16',
        'With a recording it said the text; whether the voice is like the recording has not been judged.',
      ),
      router(
        'Lines of several speakers in one call exist upstream; they are not offered here yet: make each line apart.',
      ),
    ],
    notMeasured: [
      speech('x-instructions and x-speed are of the public list; no call has tried them.'),
    ],
    cost: [
      speech('0.000015 USD a character, the brackets among them.'),
      measured('2026-12-16', '3 to 5 seconds of speech took about a second.'),
    ],
    notFound: [NO_LENGTH],
  },
}
