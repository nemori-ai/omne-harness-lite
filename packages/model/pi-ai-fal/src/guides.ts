import type { GenerationNote } from '@omne-harness/model-contract'
import {
  NO_LENGTH,
  documented,
  measured,
  type GenerationGuides,
} from '@omne-harness/pi-ai-transport/family-kit'
import { FAL_READ } from './schema.ts'

const page = (model: string) => documented(`https://fal.ai/models/${model}/llms.txt`, FAL_READ)
const SCENE = 'A paper boat drifts across a rain puddle, low angle, soft rain.'
const TURN = 'The boat turns slowly and stops at the kerb.'
const LINE = 'The last train leaves at nine.'
const NOT_SAID = 'How the maker wants a prompt written, and in which languages.'

const flux = page('fal-ai/flux/schnell')
const ltx = page('fal-ai/ltx-video')
const kokoro = page('fal-ai/kokoro/american-english')
const minimax = page('fal-ai/minimax-music/v2.6')
const kling = page('kling/v4.5-preview/text-to-video')
const klingFrames = page('kling/v4.5-preview/image-to-video')
const pixverse = page('pixverse/v7/text-to-video')
const pixverseFrame = page('pixverse/v7/image-to-video')
const magi = page('sand-ai/magi-2/text-to-video')
const magiFrames = page('sand-ai/magi-2/image-to-video')
const magiFollows = page('sand-ai/magi-2/reference-to-video')
const follow = page('alibaba/happy-wan/reference-to-video')
const edit = page('alibaba/happy-wan/edit-video')
const extend = page('alibaba/happy-wan/extend-video')
const lips = page('descript/lipsync/v2.5')
const translate = page('bytedance/seed-audio-1.5/video-translation')
const dub = page('bytedance/seed-audio-1.5/video-dubbing')
const stems = page('bytedance/seed-audio-1.5/stem-separation')
const wanGuide = documented(
  'https://www.alibabacloud.com/help/en/model-studio/happywan-video-generation-prompt-guide.md',
  FAL_READ,
)

const klingPrompt = (of: typeof kling): GenerationNote =>
  of(
    'English and other letters are counted apart: English ÷ 52,000 + others ÷ 22,000 may not pass 1, so a Chinese prompt holds 22,000 characters.',
  )
const klingCost = (of: typeof kling): readonly GenerationNote[] => [
  of('0.066 USD a second at 480p, a draft, and 0.246 at 1080p.'),
]
const klingSound = measured('2026-12-16', 'Sound is always made; there is no parameter for it.')
const klingUntried = (of: typeof kling): GenerationNote =>
  of('1080p and the lengths past 3 seconds are of the public schema; no call has tried them.')

const pixverseCost = (of: typeof kling): readonly GenerationNote[] => [
  of(
    '0.036 USD a second at 480p, 0.071 at 720p, 0.142 at 1080p, 0.266 at 2K; sound costs nothing more.',
  ),
]
const pixverseLeft = (of: typeof kling): readonly GenerationNote[] => [
  of('Without audio there is no sound. Without resolution it is 720p.'),
]
const pixverseUntried = (of: typeof kling): GenerationNote =>
  of(
    'audio, seed, the sizes past 480p and the lengths past 3 seconds are of the public schema; no call has tried them.',
  )

const magiCost = (of: typeof kling): readonly GenerationNote[] => [
  of('0.10 USD a second, always at 1080p; there is no smaller size.'),
]
const magiLeft = (of: typeof kling): readonly GenerationNote[] => [
  of(
    'Sound is made unless audio is false. The model can rewrite the prompt; whether it does when not told is not said, and there is no parameter for it here.',
  ),
]
const magiUntried = (of: typeof kling): GenerationNote =>
  of(
    'seed, the lengths past 4 seconds and the ratios are of the public schema; no call has tried them.',
  )

export const FAL_GUIDES: GenerationGuides = {
  'fal-ai/flux/schnell': {
    tasks: [
      {
        task: 'text-to-image',
        parameters: { prompt: 'a red bicycle against a white wall', aspectRatio: '1:1', count: 2 },
      },
    ],
    media: {},
    leftOut: [flux('Without aspectRatio it is 4:3, wide; without count, one picture.')],
    prompt: [],
    pitfalls: [flux('Made for speed: 4 steps. A picture found unsafe comes back black.')],
    cost: [flux('0.003 USD a megapixel, each picture counted.')],
    notMeasured: [flux('count and seed are of the public schema; no call has tried them.')],
    notFound: [NOT_SAID, NO_LENGTH],
  },
  'fal-ai/ltx-video': {
    tasks: [
      {
        task: 'text-to-video',
        parameters: {
          prompt: `${SCENE} The camera holds still. Grey light, wet asphalt.`,
          negativePrompt: 'blurry, distorted, jittery',
        },
      },
    ],
    media: {},
    leftOut: [
      ltx(
        'Without negativePrompt the model uses a list of its own faults: low quality, distorted, motion smear.',
      ),
    ],
    prompt: [
      ltx(
        'Keep it within 200 words, in one paragraph: the main action first, then movement, looks, background, camera, light.',
      ),
    ],
    pitfalls: [ltx('Neither the length, the shape nor the size can be set.')],
    cost: [ltx('0.02 USD a video.'), measured('2026-12-04', 'It took about 30 seconds.')],
    notMeasured: [ltx('negativePrompt and seed are of the public schema; no call has tried them.')],
  },
  'fal-ai/kokoro/american-english': {
    tasks: [{ task: 'speak', parameters: { prompt: LINE, voice: 'af_heart' } }],
    media: {},
    leftOut: [kokoro('Without voice, af_heart reads it.')],
    prompt: [kokoro('prompt is the text to read aloud, not a description. American English.')],
    pitfalls: [kokoro('The model also takes a speed; it is not offered here.')],
    cost: [kokoro('0.02 USD a thousand characters.')],
    notMeasured: [kokoro('voice is of the public schema; no call has tried it.')],
    notFound: [NO_LENGTH],
  },
  'fal-ai/minimax-music/v2.6': {
    tasks: [
      {
        task: 'make-music',
        parameters: {
          prompt: 'Warm indie folk, acoustic guitar, female voice, a rainy evening',
          lyrics: '[Verse]\nMorning light on the river\n[Chorus]\nWe walk slowly home',
        },
      },
      {
        task: 'make-music-without-voice',
        parameters: { prompt: 'Warm indie folk, acoustic guitar and fiddle, a rainy evening' },
      },
    ],
    media: {},
    leftOut: [measured('2026-12-02', 'Without lyrics it is instrumental.')],
    prompt: [
      minimax(
        'prompt says the style, the mood and the scene, in 10 to 2,000 characters. It does not hold the words to sing.',
      ),
      minimax(
        'lyrics: one line a line, up to 3,500 characters, with tags such as [Intro], [Verse], [Chorus], [Bridge], [Outro].',
      ),
    ],
    pitfalls: [
      minimax('A prompt under 10 characters is refused. The length of the song cannot be set.'),
    ],
    cost: [minimax('0.15 USD a song.'), measured('2026-12-02', 'It took about 3 minutes.')],
    notMeasured: [minimax('lyrics are of the public schema; no call has tried them.')],
  },
  'kling/v4.5-preview/text-to-video': {
    tasks: [
      {
        task: 'text-to-video',
        parameters: { prompt: SCENE, durationSeconds: 3, resolution: '480p', aspectRatio: '16:9' },
      },
    ],
    media: {},
    leftOut: [
      kling(
        'Without resolution it is 1080p, the dearer one; without aspectRatio 16:9. auto reads the shape from the prompt.',
      ),
      klingSound,
    ],
    prompt: [klingPrompt(kling)],
    pitfalls: [
      kling(
        '480p is a draft. Turning a draft into the same film at 1080p exists upstream and is not offered here.',
      ),
    ],
    cost: klingCost(kling),
    notMeasured: [klingUntried(kling)],
    notFound: [NOT_SAID],
  },
  'kling/v4.5-preview/image-to-video': {
    tasks: [
      {
        task: 'frames-to-video',
        parameters: {
          prompt: `@image_1 becomes @image_2. ${TURN}`,
          firstFrame: 1,
          lastFrame: 1,
          durationSeconds: 3,
          resolution: '480p',
        },
      },
    ],
    media: {
      firstFrame: [
        klingFrames(
          'The film opens on it, and takes its shape. The prompt names it @image_1. At least 300 px a side.',
        ),
      ],
      lastFrame: [
        klingFrames(
          'The film ends on it. The prompt names it @image_2. It may stand without a first frame.',
        ),
      ],
    },
    leftOut: [klingFrames('Without resolution it is 1080p, the dearer one.'), klingSound],
    prompt: [klingPrompt(klingFrames)],
    pitfalls: [klingFrames('A picture thinner than 2:5 or wider than 5:2 is refused.')],
    cost: klingCost(klingFrames),
    notMeasured: [
      klingUntried(klingFrames),
      klingFrames('lastFrame without firstFrame is of the public schema; no call has tried it.'),
    ],
    notFound: [NOT_SAID],
  },
  'pixverse/v7/text-to-video': {
    tasks: [
      {
        task: 'text-to-video',
        parameters: {
          prompt: SCENE,
          durationSeconds: 3,
          resolution: '480p',
          aspectRatio: '16:9',
          audio: true,
        },
      },
    ],
    media: {},
    leftOut: pixverseLeft(pixverse),
    prompt: [pixverse('Up to 20,000 characters.')],
    pitfalls: [],
    cost: pixverseCost(pixverse),
    notMeasured: [pixverseUntried(pixverse)],
    notFound: [NOT_SAID],
  },
  'pixverse/v7/image-to-video': {
    tasks: [
      {
        task: 'frames-to-video',
        parameters: {
          prompt: TURN,
          firstFrame: 1,
          durationSeconds: 3,
          resolution: '480p',
          audio: true,
        },
      },
    ],
    media: {
      firstFrame: [
        pixverseFrame('The film opens on it, and takes its shape. There is no last frame.'),
      ],
    },
    leftOut: pixverseLeft(pixverseFrame),
    prompt: [
      pixverseFrame('It says how things move; up to 20,000 characters, and may be left out.'),
    ],
    pitfalls: [],
    cost: pixverseCost(pixverseFrame),
    notMeasured: [pixverseUntried(pixverseFrame)],
    notFound: [NOT_SAID],
  },
  'sand-ai/magi-2/text-to-video': {
    tasks: [
      {
        task: 'text-to-video',
        parameters: { prompt: SCENE, durationSeconds: 4, aspectRatio: '16:9', audio: true },
      },
    ],
    media: {},
    leftOut: magiLeft(magi),
    prompt: [magi('Up to 15,000 characters.')],
    pitfalls: [],
    cost: magiCost(magi),
    notMeasured: [magiUntried(magi)],
    notFound: [NOT_SAID],
  },
  'sand-ai/magi-2/image-to-video': {
    tasks: [
      {
        task: 'frames-to-video',
        parameters: {
          prompt: TURN,
          firstFrame: 1,
          lastFrame: 1,
          durationSeconds: 4,
          aspectRatio: '16:9',
        },
      },
    ],
    media: {
      firstFrame: [magiFrames('The film opens on it.')],
      lastFrame: [magiFrames('The film ends on it; it may be left out.')],
    },
    leftOut: [
      ...magiLeft(magiFrames),
      magiFrames('Without aspectRatio it is 16:9, whatever the shape of the picture.'),
    ],
    prompt: [magiFrames('It says how things move; up to 15,000 characters, and may be left out.')],
    pitfalls: [],
    cost: magiCost(magiFrames),
    notMeasured: [magiUntried(magiFrames)],
    notFound: [NOT_SAID],
  },
  'sand-ai/magi-2/reference-to-video': {
    tasks: [
      {
        task: 'references-to-video',
        parameters: {
          prompt: 'The person of the picture says the words of the recording, facing the camera.',
          images: 1,
          videos: 1,
          audios: 1,
          durationSeconds: 4,
          aspectRatio: '16:9',
        },
      },
    ],
    media: {
      images: [magiFollows('Who or what is in it, up to 10.')],
      videos: [magiFollows('Movement to follow, up to 5, each 2 to 30 seconds and 30 in all.')],
      audios: [
        magiFollows('Up to 5, each 2 to 30 seconds and 30 in all.'),
        measured(
          '2026-12-16',
          'With one picture and one recording the person of the picture spoke.',
        ),
      ],
    },
    leftOut: magiLeft(magiFollows),
    prompt: [magiFollows('Up to 15,000 characters; it may be left out when a reference is given.')],
    pitfalls: [],
    cost: [...magiCost(magiFollows), magiFollows('The references cost nothing.')],
    notMeasured: [
      magiFollows(
        'videos, more than one of each, seed and the lengths past 4 seconds are of the public schema; no call has tried them.',
      ),
    ],
    notFound: ['How the prompt names one reference among several.', NOT_SAID],
  },
  'alibaba/happy-wan/reference-to-video': {
    tasks: [
      {
        task: 'references-to-video',
        parameters: {
          prompt:
            'The man of Image 1 walks as in Video 1 and says, in the voice of Audio 1: "The last train leaves at nine."',
          images: 1,
          videos: 1,
          audios: 1,
          durationSeconds: 5,
          resolution: '480p',
          aspectRatio: '16:9',
        },
      },
    ],
    media: {
      images: [follow('Subjects, places or styles, up to 50: Image 1 is the first.')],
      videos: [
        follow(
          'Movement, camera or style, up to 10: Video 1 is the first. Each 2 to 45 seconds, 45 in all, 24 to 60 frames a second.',
        ),
      ],
      audios: [
        follow(
          'Voices or sounds, up to 10: Audio 1 is the first. Each 2 to 45 seconds, 45 in all.',
        ),
      ],
    },
    leftOut: [
      follow(
        'Without durationSeconds it is 5 seconds; without resolution 1080p, the dearest; without aspectRatio the shape follows the media given. Sound is made unless audio is false.',
      ),
    ],
    prompt: [
      follow(
        'Say what to take from each reference, by its name and number. Up to 25,000 characters.',
      ),
      wanGuide(
        'English or Chinese. Shots by time without gaps: "0–4 seconds: …". Write speech word for word.',
      ),
    ],
    pitfalls: [
      follow(
        'Use it when there is a film or a recording to follow. A length the model picks by itself exists upstream and is not offered here, for the price follows it. With pictures alone alibaba/happywan follows them too; to change a film use alibaba/happy-wan/edit-video.',
      ),
    ],
    cost: [
      follow(
        'The seconds of the product and of each reference film are charged: 0.05 USD a second at 480p, 0.10 at 720p, 0.20 at 1080p, at half price until 2027-01-14. Pictures and recordings cost nothing.',
      ),
    ],
    notMeasured: [
      follow(
        'Nothing of this model has been tried by a call; its sisters edit-video and extend-video have.',
      ),
    ],
  },
  'alibaba/happy-wan/edit-video': {
    tasks: [
      {
        task: 'edit-video',
        parameters: {
          sourceVideo: 1,
          prompt:
            'In Video 1, make it night and let it rain; keep the man, his words and the camera.',
          resolution: '480p',
        },
      },
      {
        task: 'edit-video-by-references',
        parameters: {
          sourceVideo: 1,
          images: 1,
          videos: 1,
          audios: 1,
          prompt:
            'Put the hat of Image 1 on the man of Video 1, let him walk as in Video 2 and speak in the voice of Audio 1.',
          resolution: '480p',
        },
      },
    ],
    media: {
      sourceVideo: [
        edit('The film to change. The prompt names it Video 1. The product is as long as it is.'),
      ],
      images: [edit('What to take looks from, up to 50: Image 1 is the first.')],
      videos: [
        edit(
          'What to take movement or style from, up to 9: they go on from Video 2. All films together last at most 45 seconds.',
        ),
      ],
      audios: [
        edit(
          'Voices or sounds to take, up to 10: Audio 1 is the first. Each 2 to 45 seconds, 45 in all.',
        ),
      ],
    },
    leftOut: [
      edit('Without resolution it is 1080p, the dearest. It has sound unless audio is false.'),
    ],
    prompt: [
      edit('Say what to change and, beside it, what stays. Up to 25,000 characters.'),
      wanGuide(
        'English or Chinese. The words of the maker for the media are @Image1, @Video1 or Image 1, Video 1.',
      ),
    ],
    pitfalls: [edit('The length cannot be set: the product is as long as sourceVideo.')],
    cost: [
      edit(
        'The seconds of sourceVideo, of each reference film and of the product are all charged: 0.05 USD a second at 480p, 0.10 at 720p, 0.20 at 1080p, at half price until 2027-01-14.',
      ),
    ],
    notMeasured: [
      edit(
        'images, videos and audios, 720p, 1080p and audio are of the public schema; no call has tried them.',
      ),
    ],
  },
  'alibaba/happy-wan/extend-video': {
    tasks: [
      {
        task: 'extend-video',
        parameters: {
          sourceVideo: 1,
          prompt: 'He puts the cup down and walks out to the left.',
          durationSeconds: 5,
          resolution: '480p',
        },
      },
      {
        task: 'extend-video-by-references',
        parameters: {
          sourceVideo: 1,
          videos: 1,
          prompt: 'He leaves and enters the room of Video 2.',
          durationSeconds: 5,
          resolution: '480p',
        },
      },
    ],
    media: {
      sourceVideo: [extend('The film to go on from; the prompt names it Video 1.')],
      videos: [
        extend(
          'Films to follow, up to 9: they go on from Video 2. All films together last at most 45 seconds.',
        ),
      ],
    },
    leftOut: [
      extend(
        'Without durationSeconds it is 5 seconds; without resolution 1080p, the dearest. Sound is made unless audio is false.',
      ),
    ],
    prompt: [extend('Say what happens next. Up to 25,000 characters.')],
    pitfalls: [
      measured(
        '2026-12-16',
        'Only the new part comes back, without sourceVideo: join the two yourself.',
      ),
      extend('No pictures or recordings to follow here; edit-video takes them.'),
    ],
    cost: [
      extend(
        'The seconds of sourceVideo, of each reference film and of the new part are all charged: 0.05 USD a second at 480p, 0.10 at 720p, 0.20 at 1080p, at half price until 2027-01-14.',
      ),
    ],
    notMeasured: [
      extend(
        'videos, 720p, 1080p and the lengths past 2 seconds are of the public schema; no call has tried them.',
      ),
    ],
  },
  'descript/lipsync/v2.5': {
    tasks: [{ task: 'lip-sync', parameters: { sourceVideo: 1, audios: 1 } }],
    media: {
      sourceVideo: [
        lips('The film whose mouth is changed: one face to be seen, at least 64 px of it.'),
      ],
      audios: [lips('The speech the lips follow. It takes the place of the sound of the film.')],
    },
    leftOut: [],
    prompt: [],
    pitfalls: [
      measured(
        '2026-12-16',
        'The product is as long as the shorter of the two: cut the film and the recording to one length first.',
      ),
      lips('It must last from 0.54 to 600 seconds. It takes no words: make the recording first.'),
    ],
    cost: [lips('0.08 USD a second of product.')],
  },
  'bytedance/seed-audio-1.5/video-translation': {
    tasks: [{ task: 'translate-video', parameters: { sourceVideo: 1, language: 'zh' } }],
    media: {
      sourceVideo: [
        translate(
          'A film with speech in Chinese or English, 4 to 360 seconds, 12 to 60 frames a second, about 480p to 1080p.',
        ),
      ],
    },
    leftOut: [],
    prompt: [],
    pitfalls: [
      translate('language is the one to speak in; the one spoken is found out.'),
      measured(
        '2026-12-16',
        'Subtitles and a sound track are made beside the film; only the film comes back.',
      ),
    ],
    cost: [translate('0.90 USD a minute.')],
    notMeasured: [
      translate('The languages beside zh are of the public schema; no call has tried them.'),
    ],
  },
  'bytedance/seed-audio-1.5/video-dubbing': {
    tasks: [
      {
        task: 'dub-video',
        parameters: {
          sourceVideo: 1,
          prompt: 'A tired man in his fifties, low and slow: "The last train leaves at nine."',
        },
      },
      {
        task: 'dub-video-by-voices',
        parameters: {
          sourceVideo: 1,
          audios: 1,
          prompt:
            'The man speaks in the voice of the first recording: "The last train leaves at nine."',
        },
      },
    ],
    media: {
      sourceVideo: [
        dub('The film to speak to: lines, rhythm and times follow it. 4 to 360 seconds.'),
      ],
      audios: [
        dub(
          'Voices to speak in, up to 6, each 2 to 30 seconds and 180 in all. The prompt says which speaker takes which, in the order given.',
        ),
      ],
    },
    leftOut: [],
    prompt: [
      dub(
        'All the words that are spoken, with the voice, the feeling and the pace of each. Up to 10,000 characters.',
      ),
    ],
    pitfalls: [
      measured(
        '2026-12-16',
        'A recording comes back, as long as the film; it is not laid under the film.',
      ),
    ],
    cost: [dub('0.60 USD a minute of the longer of the film and the recording.')],
    notMeasured: [dub('audios are of the public schema; no call has tried them.')],
  },
  'bytedance/seed-audio-1.5/stem-separation': {
    tasks: [{ task: 'split-sound', parameters: { sourceAudio: 1 } }],
    media: { sourceAudio: [stems('The recording to split, 2 to 360 seconds.')] },
    leftOut: [],
    prompt: [],
    pitfalls: [
      measured(
        '2026-12-16',
        'Three recordings of the full length come back, in this order: voice, sound effects, music. Which is which is told by the order alone.',
      ),
    ],
    cost: [stems('0.05 USD a minute for each of the three: 0.15 a minute.')],
  },
}
