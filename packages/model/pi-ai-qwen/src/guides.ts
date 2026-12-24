import type { GenerationGuide, GenerationNote } from '@omne-harness/model-contract'
import {
  NO_LENGTH,
  documented,
  measured,
  type GenerationGuides,
} from '@omne-harness/pi-ai-transport/family-kit'

const READ = '2026-12-24'
const STUDIO = 'https://www.alibabacloud.com/help/en/model-studio'
const guide = documented(`${STUDIO}/happywan-video-generation-prompt-guide.md`, READ)
const api = documented(`${STUDIO}/happywan-video-generation-api-reference.md`, READ)
const videos = documented('https://openrouter.ai/api/v1/videos/models', READ)
const speech = documented('https://openrouter.ai/api/v1/audio/speech/models', READ)
const next = documented('https://openrouter.ai/docs/guides/overview/multimodal/tts.md', READ)

const happyWan = (
  given: Readonly<{
    leftOut: readonly GenerationNote[]
    cost: readonly GenerationNote[]
    untried: string
    own?: GenerationGuide['own']
  }>,
) =>
  ({
    tasks: [
      {
        task: 'text-to-video',
        parameters: {
          prompt:
            '0–3 seconds: an orange cat runs along a wet stone path toward the eaves, tracking shot from the side. No music. Keep the rain.',
          durationSeconds: 3,
          resolution: '480p',
          aspectRatio: '16:9',
        },
      },
      {
        task: 'frames-to-video',
        parameters: {
          prompt: 'The cat looks up as the rain stops.',
          durationSeconds: 3,
          resolution: '480p',
          firstFrame: 1,
          lastFrame: 1,
        },
      },
      {
        task: 'references-to-video',
        parameters: {
          prompt: 'The cat of @Image1 crosses the courtyard of @Image2 at dusk.',
          durationSeconds: 3,
          resolution: '480p',
          images: 2,
        },
      },
    ],
    media: {
      firstFrame: [api('The film opens on it exactly. It may stand without a last frame.')],
      lastFrame: [api('The film ends on it. It may stand without a first frame.')],
      images: [
        guide(
          'Subjects, clothes, places, styles or key frames. The prompt names them @Image1, @Image2 in the order given, and says what to take from each and what to leave.',
        ),
      ],
    },
    ...(given.own === undefined ? {} : { own: given.own }),
    leftOut: [
      ...given.leftOut,
      api(
        'On the interface of the maker a resolution left out is 1080p: give it, for the price follows it.',
      ),
    ],
    prompt: [
      api(
        'English or Chinese. The maker cuts off what is too long without a word, so it is refused here first.',
      ),
      guide(
        'Shots by time without gaps, to a tenth of a second: "0–4 seconds: …". Write speech word for word and say who speaks it.',
      ),
      guide('Say what to leave out in the prompt itself: "No subtitles. No music."'),
    ],
    pitfalls: [
      videos(
        'No reference video or recording here. To follow one, use alibaba/happy-wan/reference-to-video; to change or go on with a film, alibaba/happy-wan/edit-video or extend-video.',
      ),
    ],
    cost: given.cost,
    notMeasured: [videos(given.untried)],
  }) as const

const DELIVERY = {
  'x-instructions': [next('How the whole text is read: tone, pace, feeling.')],
  'x-speed': [next('1 when left out.')],
} as const
const TEXT = 'The last train leaves at nine.'
const spoken = (voice: string | null) =>
  [{ task: 'speak', parameters: { text: TEXT, ...(voice === null ? {} : { voice }) } }] as const

export const QWEN_GUIDES: GenerationGuides = {
  'alibaba/happywan': happyWan({
    leftOut: [api('Sound is made unless audio is false; the price is the same.')],
    cost: [
      videos('0.05 USD a second at 480p, 0.10 at 720p, 0.20 at 1080p.'),
      measured('2026-12-16', '2 seconds at 480p took 155 seconds.'),
    ],
    untried:
      'images, seed, 720p, 1080p, the lengths past 2 seconds and the ratios beside 16:9 are of the public list; no call has tried them.',
  }),
  'alibaba/happywan-prime': happyWan({
    own: {
      'x-dynamicRange': [
        api('hdr is a brighter picture for screens that show it, at 4K alone; sdr when left out.'),
      ],
    },
    leftOut: [measured('2026-12-16', 'Sound is made unless audio is false.')],
    cost: [
      videos(
        '0.068 USD a second at 480p, 0.14 at 720p, 0.28 at 1080p, 0.51 at 4K. The faster of the two HappyWans.',
      ),
      measured('2026-12-16', '2 seconds at 480p took 43 seconds.'),
    ],
    untried:
      'images, seed, lastFrame, x-dynamicRange, 720p to 4K, the lengths past 2 seconds and the ratios beside 16:9 are of the public list; no call has tried them.',
  }),
  'qwen/qwen-audio-3.1-tts-flash': {
    tasks: spoken('longanhuan_v3.1'),
    media: {},
    leftOut: [measured('2026-12-16', 'Without voice, longanhuan_v3.1 reads it.')],
    own: DELIVERY,
    prompt: [
      speech(
        'text is read aloud. The model has tags for emotion and for sounds that are not words; the list does not name them.',
      ),
    ],
    pitfalls: [next('A voice whose name ends in a locale is of that language: _pt_br, _hi, _tr.')],
    cost: [measured('2026-12-16', '3.8 seconds of speech cost 0.00009 USD and took 1.9 seconds.')],
    notMeasured: [
      speech(
        'The voices beside longanhuan_v3.1, x-instructions and x-speed are of the public list; no call has tried them.',
      ),
    ],
    notFound: [NO_LENGTH],
  },
  'qwen/qwen-audio-3.1-tts-plus': {
    tasks: spoken('longanlingxin_v3.1'),
    media: {},
    leftOut: [measured('2026-12-16', 'Without voice, longanlingxin_v3.1 reads it.')],
    own: DELIVERY,
    prompt: [
      speech(
        'text is read aloud. The model has emotion tags and SSML; the list does not name them.',
      ),
    ],
    pitfalls: [speech('Few voices; qwen/qwen-audio-3.1-tts-flash has many more.')],
    cost: [
      speech('0.00003 USD a character.'),
      measured('2026-12-16', '3.3 seconds of speech took 2.9 seconds.'),
    ],
    notMeasured: [
      speech(
        'The voices beside longanlingxin_v3.1, x-instructions and x-speed are of the public list; no call has tried them.',
      ),
    ],
    notFound: [NO_LENGTH],
  },
  'qwen/qwen-audio-3.1-tts-next': {
    tasks: spoken(null),
    media: {},
    leftOut: [
      next(
        'It has no voices to choose: the speaker, the tone and the delivery are described in text itself.',
      ),
    ],
    own: { 'x-speed': DELIVERY['x-speed'] },
    prompt: [speech('The description and the words to speak count together.')],
    pitfalls: [
      measured(
        '2026-12-16',
        'Given a reference recording it spoke other words than the text, so none is taken here.',
      ),
    ],
    cost: [measured('2026-12-16', '6.4 seconds of speech cost 0.00058 USD and took 19.7 seconds.')],
    notMeasured: [speech('x-speed is of the public list; no call has tried it.')],
    notFound: ['How the maker wants the description told apart from the words to speak.'],
  },
  'qwen/qwen3-tts-1.7b': {
    tasks: spoken('vivian'),
    media: {},
    leftOut: [measured('2026-12-16', 'Without voice, vivian reads it.')],
    prompt: [
      speech(
        'text is read aloud as it is written, in one of 10 languages, English, Chinese, Japanese and Korean among them.',
      ),
    ],
    own: {
      'x-speed': [
        ...DELIVERY['x-speed'],
        speech(
          'One of the two providers of this model does not list it: there it may do nothing, or be refused.',
        ),
      ],
    },
    pitfalls: [],
    cost: [
      speech('0.00002 USD a character.'),
      measured('2026-12-16', '4 seconds of speech took half a second.'),
    ],
    notMeasured: [
      speech(
        'The voices beside vivian and x-speed are of the public list; no call has tried them.',
      ),
    ],
    notFound: [NO_LENGTH],
  },
  'qwen/qwen3-asr-0.6b': {
    tasks: [{ task: 'transcribe', parameters: { sourceAudio: 1, language: 'en' } }],
    media: {
      sourceAudio: [
        documented('https://openrouter.ai/openapi.json', READ)('The recording to write down.'),
      ],
    },
    leftOut: [
      documented(
        'https://openrouter.ai/openapi.json',
        READ,
      )('Without language the model finds it out.'),
    ],
    prompt: [],
    pitfalls: [
      documented(
        'https://openrouter.ai/openapi.json',
        READ,
      )('It gives the words alone: no times and no speakers.'),
    ],
    cost: [
      documented(
        'https://openrouter.ai/api/v1/models?output_modalities=transcription',
        READ,
      )('0.0000033 USD a second of sound: about 0.012 an hour.'),
    ],
  },
}
