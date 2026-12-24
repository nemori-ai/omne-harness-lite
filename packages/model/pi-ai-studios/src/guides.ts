import type { GenerationNote } from '@omne-harness/model-contract'
import {
  NO_LENGTH,
  documented,
  measured,
  type GenerationGuides,
} from '@omne-harness/pi-ai-transport/family-kit'

const READ = '2026-12-24'
const TRIED = '2026-12-24'
const flux = documented('https://docs.bfl.ml/guides/prompting_video_omni_reference.md', READ)
const fluxLimits = documented('https://docs.bfl.ml/flux_3_1/flux31_video_overview.md', READ)
const muse = documented('https://dev.meta.ai/docs/muse-video.md', READ)
const museSkill = documented('https://dev.meta.ai/docs/skills/muse-video-2-guide.md', READ)
const museImage = documented('https://dev.meta.ai/docs/muse-image.md', READ)
const images = documented('https://openrouter.ai/api/v1/images/models', READ)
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
  'meta/muse-image-2': {
    tasks: [
      {
        task: 'text-to-image',
        parameters: {
          prompt:
            'A corner shop on a rainy night, eye level, realistic film still. On its glass door a handwritten sign in red reads "热汤面 十二元".',
          aspectRatio: '16:9',
          resolution: '1K',
        },
      },
      {
        task: 'edit-image',
        parameters: {
          prompt:
            'The woman from @Image1 stands behind the glass door of the shop in @Image2. Keep her face and clothes; keep the shop and the words on its door.',
          images: 2,
          aspectRatio: '16:9',
          resolution: '2K',
        },
      },
    ],
    media: {
      images: [
        museImage(
          'The picture to change, or several to put together. The prompt names them @Image1, @Image2 in the order given, capital I and no space, and says what each is for.',
        ),
      ],
    },
    leftOut: [
      measured(
        TRIED,
        'Without aspectRatio and resolution the model picks: 1792x1344 for a scene; a change of one picture kept its shape and doubled its size.',
      ),
    ],
    prompt: [
      measured(TRIED, 'Words to be written go in quotes: a Chinese sign came right in both tries.'),
      museImage(
        'Say subject, setting, style and framing, where the light comes from and what it does to skin and cloth.',
      ),
    ],
    pitfalls: [
      measured(
        TRIED,
        'A change may take away what the prompt does not name: asked only to put out the lights, it took a sign off the door. Say what stays.',
      ),
      measured(
        TRIED,
        'resolution is a tier: 1K at 16:9 is 1024x576, 2K is 2048x1152, 4K is 2848x1600, too small for a 4K film.',
      ),
      measured(
        TRIED,
        'A famous person named in the prompt is refused, free. The faces it makes are refused by Seedance: make those with Seedream 5.5.',
      ),
    ],
    cost: [
      measured(
        TRIED,
        '0.01 USD a picture, whatever its size and however many are given. 6 to 10 seconds; changes took 24 to 64.',
      ),
    ],
    notFound: [NO_LENGTH],
    notMeasured: [
      images(
        'More than 2 pictures at once, given or made, and the ratios beside 16:9, 3:4 and 4:1 are of the public list; no call has tried them.',
      ),
    ],
  },
  'meta/muse-video-2': {
    tasks: [
      {
        task: 'text-to-video',
        parameters: {
          prompt:
            'A shop on a rainy night. Shot 1 (0-3s), medium: a man in a wet raincoat comes in and asks in Mandarin: "还有热的吗？" Shot 2 (3-6s), close-up at the till: the clerk smiles and answers in Mandarin: "就剩这一碗，给你留着呢。" No music, no subtitles.',
          durationSeconds: 6,
          aspectRatio: '16:9',
        },
      },
      {
        task: 'references-to-video',
        parameters: {
          prompt:
            'Lin from @Image1 stands before the shop in @Image2 and says in the voice of @Audio1: "今天的雨真大。" The camera moves as in @Video1.',
          durationSeconds: 4,
          images: 2,
          audios: 1,
          videos: 1,
        },
      },
      {
        task: 'edit-video',
        parameters: {
          prompt: 'Restyle @Video1 as a watercolour.',
          durationSeconds: 6,
          sourceVideo: 1,
        },
      },
      {
        task: 'extend-video',
        parameters: {
          prompt:
            'Continue seamlessly from the previous video. Zhou from @Image1 says in Mandarin: "好，听你的。"',
          durationSeconds: 4,
          sourceVideo: 1,
          'x-task': 'extend',
          images: 1,
        },
      },
    ],
    media: {
      sourceVideo: [
        measured(
          TRIED,
          'The film to change, @Video1; its lines were spoken again. Its size must be one of 1280x720, 720x1280, 960x720, 720x960, 720x720, 1680x720.',
        ),
        muse(
          'Any film given: 24 frames a second, 4 seconds or more, 30 in all. A Seedance film at 720p fits at 16:9 and 9:16 only.',
        ),
      ],
      videos: [
        muse('Films to take a move, a dance or a look from: @Video1, …, after sourceVideo.'),
      ],
      images: [
        measured(
          TRIED,
          'People, places, props: @Image1, …. "Opens on @Image1", "ends as @Image2" made them first and last frame.',
        ),
      ],
      audios: [
        museSkill(
          'A voice (10 to 12 seconds; no words about how it sounds) or a song: @Audio1, …. To have it as it is, end with "Copy the audio from @Audio1 as is.", but not beside x-task.',
        ),
      ],
    },
    own: {
      'x-task': [
        measured(
          TRIED,
          'extend goes on from sourceVideo, called "the previous video": only the new part comes back. Give its people as images again.',
        ),
      ],
    },
    leftOut: [
      muse('aspectRatio is 16:9.'),
      measured(TRIED, 'Sound is always made, and there is no seed.'),
      measured(
        TRIED,
        'A change is as long as durationSeconds, not as its film: 6 seconds asked at 4 came back hurried.',
      ),
    ],
    prompt: [
      measured(
        TRIED,
        'One film holds several shots with their times; two Chinese lines came word for word, each from its own speaker.',
      ),
      museSkill(
        'Only what is seen and heard; who speaks, the line in quotes, once. Best at about 10 seconds. "No speech", "no music" if so.',
      ),
    ],
    pitfalls: [
      measured(TRIED, 'Photographic faces that models made are taken.'),
      muse('Stars, politicians and film characters are refused, named or shown.'),
      measured(TRIED, 'A sign in the back lost its words when the film was gone on with.'),
      muse('Meta keeps what is given and made for 30 days.'),
    ],
    cost: [
      measured(
        TRIED,
        '0.08 USD a second made, and as much a second of film given; pictures and recordings are free. 24 to 56 seconds.',
      ),
    ],
    notFound: [NO_LENGTH],
    notMeasured: [
      videos(
        'videos, WAV, lengths past 6 seconds, the ratios beside 16:9, how like a voice is to its recording, and how close the lips are to the words.',
      ),
    ],
  },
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
