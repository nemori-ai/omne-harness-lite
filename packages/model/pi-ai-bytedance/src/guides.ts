import type { GenerationNote } from '@omne-harness/model-contract'
import {
  NO_LENGTH,
  documented,
  measured,
  type GenerationGuides,
} from '@omne-harness/pi-ai-transport/family-kit'

const READ = '2026-12-24'
const TRIED = '2026-12-24'
const ARK = 'https://docs.byteplus.com/en/docs/ModelArk'
const image = documented(`${ARK}/image-generation-tutorial`, READ)
const seedance = documented(`${ARK}/seedance-2-5-prompt-guide`, READ)
const task = documented(`${ARK}/create-video-generation-task-api`, READ)
const tutorial = documented(`${ARK}/seedance-2-5-and-2-6`, READ)
const newest = documented(`${ARK}/seedance-2-6`, READ)
const sound = documented(`${ARK}/seed-audio-1-5`, READ)
const script = documented(`${ARK}/seed-audio-1-5-prompt-guide`, READ)
const images = documented('https://openrouter.ai/api/v1/images/models', READ)
const videos = documented('https://openrouter.ai/api/v1/videos/models', READ)
const speech = documented('https://openrouter.ai/api/v1/audio/speech/models', READ)
const router = documented('https://openrouter.ai/docs/guides/overview/multimodal/tts.md', READ)
const faces = documented(
  'https://openrouter.ai/docs/cookbook/video-generation/reference-to-video.md',
  READ,
)

const seedanceGuide = (
  given: Readonly<{
    leftOut: readonly GenerationNote[]
    cost: readonly GenerationNote[]
    pitfall: GenerationNote
  }>,
) =>
  ({
    tasks: [
      {
        task: 'text-to-video',
        parameters: {
          prompt:
            '0s-4s: a paper boat drifts across a rain puddle, low angle, soft rain. No subtitles, no BGM.',
          durationSeconds: 4,
          resolution: '480p',
          aspectRatio: '16:9',
          audio: true,
        },
      },
      {
        task: 'frames-to-video',
        parameters: {
          prompt: 'The boat turns slowly and stops at the kerb.',
          durationSeconds: 4,
          resolution: '480p',
          firstFrame: 1,
          lastFrame: 1,
        },
      },
      {
        task: 'references-to-video',
        parameters: {
          prompt: 'The boat of Image 1 crosses the street of Image 2 in the rain.',
          durationSeconds: 4,
          resolution: '480p',
          images: 2,
        },
      },
    ],
    media: {
      firstFrame: [
        seedance('The film opens on it exactly, and its shape sets the shape of the film.'),
      ],
      lastFrame: [
        seedance('The film ends on it; give it the shape of the first frame, or it is stretched.'),
      ],
      images: [
        seedance(
          'Subjects, places, styles or key frames. The prompt names them Image 1, Image 2 in the order given, and says what each is for: "Images 1-2 are the boy, Image 3 is the street".',
        ),
        seedance('1 to 8 subjects are steady; more may need several tries.'),
      ],
    },
    own: {
      'x-format': [
        tutorial(
          'mov keeps more colour and holds its sound unpacked: ask for it when the film is to be cut, changed or gone on with. Without it the film is an mp4.',
        ),
      ],
    },
    leftOut: [videos('Sound is made unless audio is false.'), ...given.leftOut],
    prompt: [
      task(
        'Keep it under 1,000 English words or 500 Chinese characters: past that the model drops details.',
      ),
      seedance(
        'Shots by time, in whole seconds and without gaps: "0-3s: … 3-8s: …", or "Shot 1: …".',
      ),
      seedance(
        'Say what to leave out only for subtitles and sound: "no subtitles", "no BGM"; say everything else as what is there. Speech in more than 10 languages.',
      ),
    ],
    pitfalls: [
      faces(
        'A picture that may show a real person is refused. A face made by Seedream 5.5, sent unchanged within 30 days, is taken.',
      ),
      seedance(
        'A length of -1, by which the model picks its own, exists upstream. It is not offered here, for the price follows the length and could not be told before the call.',
      ),
      given.pitfall,
    ],
    cost: given.cost,
    notFound: ['Which resolution and shape hold when they are left out: give both.'],
    notMeasured: [
      videos(
        'images, seed, x-format, the lengths past 4 seconds and the ratios beside 16:9 are of the public list; no call has tried them.',
      ),
    ],
  }) as const

const seedance26Guide = (
  given: Readonly<{ cost: readonly GenerationNote[]; notMeasured: string; smallest: string }>,
) =>
  ({
    tasks: [
      {
        task: 'text-to-video',
        parameters: {
          prompt:
            '0s-3s: a shop on a rainy night, medium shot, a man in a wet raincoat pushes the door open and asks: {还有热的吗？}\n3s-6s: cut to the till, close-up, the clerk looks up, smiles and answers: {就剩这一碗，给你留着呢。}\n<rain><door bell>. No subtitles, no BGM.',
          durationSeconds: 6,
          resolution: '720p',
          aspectRatio: '16:9',
          audio: true,
        },
      },
      {
        task: 'frames-to-video',
        parameters: {
          prompt: 'The lights of the shop go out one by one. Fixed camera, nobody, only rain.',
          durationSeconds: 4,
          resolution: '720p',
          firstFrame: 1,
          lastFrame: 1,
        },
      },
      {
        task: 'references-to-video',
        parameters: {
          prompt:
            'Image 1 is Lin, Image 2 is the shop. 0s-2s: wide, Lin steps out of the shop of Image 2. 2s-4s: cut to her close-up, she says: {老周，伞忘了。} No subtitles, no BGM.',
          durationSeconds: 4,
          resolution: '720p',
          aspectRatio: '16:9',
          images: 2,
        },
      },
    ],
    media: {
      firstFrame: [
        measured(
          TRIED,
          'The film opens on it and takes its shape: an aspectRatio beside it was not followed.',
        ),
      ],
      lastFrame: [measured(TRIED, 'The film ended on it. Make it the shape of the first.')],
      images: [
        newest(
          'People, places, props or looks. The prompt names them Image 1, Image 2 in the order given and says what each is for.',
        ),
        measured(TRIED, 'A face, its clothes and the words of a sign were kept over a cut.'),
      ],
    },
    own: {
      'x-format': [
        measured(
          TRIED,
          'mov came in 4:4:4 colour with unpacked sound: for a film to be cut or graded. Without it, mp4.',
        ),
      ],
    },
    leftOut: [videos('Sound is made unless audio is false.')],
    prompt: [
      task(
        'Keep it under 1,000 English words or 500 Chinese characters: past that the model drops details.',
      ),
      measured(
        TRIED,
        'One film holds several shots: two, each with its time and its Chinese line, came with the cut in place, both lines word for word, each from its own speaker.',
      ),
      newest(
        'Marks: {speech}, <sound effect>, (music), 【subtitle】. Before a line that is not Chinese, name its language.',
      ),
      seedance('Times in whole seconds, without gaps. Say what must not be: "no subtitles".'),
    ],
    pitfalls: [
      measured(
        TRIED,
        'A photographic face is refused at once, free, even one another model made. A face made by Seedream 5.5 and sent unchanged, within 30 days, is taken.',
      ),
      measured(
        TRIED,
        'A film can fail at its end because its sound is like a protected work, free of charge: say which sounds you want, or "no BGM".',
      ),
      measured(
        TRIED,
        'Films and recordings are taken only at a public address, so not here: to change a film, go on with it or speak in a given voice, meta/muse-video-2 takes them.',
      ),
      measured(TRIED, given.smallest),
      newest('Past 720p the film is 10-bit H.265, which some players do not open.'),
    ],
    cost: given.cost,
    notMeasured: [
      videos(given.notMeasured),
      measured(TRIED, 'How close the lips are to the words was not judged.'),
    ],
  }) as const

export const BYTEDANCE_GUIDES: GenerationGuides = {
  'bytedance-seed/seedream-5-5': {
    tasks: [
      {
        task: 'text-to-image',
        parameters: {
          prompt: 'a red bicycle against a white wall, soft morning light',
          aspectRatio: '1:1',
          resolution: '1K',
        },
      },
      {
        task: 'edit-image',
        parameters: {
          prompt: 'Put the hat of Image 2 on the man of Image 1; keep everything else of Image 1.',
          images: 2,
          resolution: '1K',
        },
      },
    ],
    media: {
      images: [
        image(
          'The picture to edit and what to take from others, in one list. The prompt names them Image 1, Image 2 in the order given and says which is edited.',
        ),
      ],
    },
    leftOut: [
      images('aspectRatio also takes auto; the list does not say what holds when it is left out.'),
    ],
    prompt: [image('Keep it under 600 English words: past that the model drops details.')],
    pitfalls: [
      measured('2026-12-05', 'One picture a call.'),
      images(
        'A picture without a background (background) exists upstream; it is not offered here yet.',
      ),
    ],
    cost: [
      measured(
        '2026-12-05',
        '1K cost 0.020 USD and took 18 to 24 seconds; each picture given added 0.008.',
      ),
      images(
        'The list prices two larger tiers at 0.035 and 0.079 USD, without naming their sizes.',
      ),
    ],
    notMeasured: [
      images('1.5K, 2K and the ratios beside 1:1 are of the public list; no call has tried them.'),
    ],
  },
  'bytedance/seedance-2.5': seedanceGuide({
    leftOut: [measured('2026-12-05', 'The price is the same with sound and without.')],
    pitfall: measured('2026-12-08', 'A broken picture is refused at once and costs nothing.'),
    cost: [
      measured(
        '2026-12-05',
        '4 seconds at 480p cost 0.415 USD and took about 100 seconds; long films have taken half an hour.',
      ),
      videos(
        '0.0000107 USD a video token, 0.0000117 at 1080p: worked out from width × height × 24 ÷ 1024 a second, about 0.10 USD a second at 480p, 0.23 at 720p, 0.57 at 1080p.',
      ),
    ],
  }),
  'bytedance/seedance-2.5-flash': seedanceGuide({
    leftOut: [],
    pitfall: videos('No 1080p: 480p and 720p only.'),
    cost: [
      measured('2026-12-16', '4 seconds at 480p cost 0.272 USD and took 32 seconds.'),
      videos(
        '0.000007 USD a video token: worked out, about 0.07 USD a second at 480p and 0.15 at 720p.',
      ),
    ],
  }),
  'bytedance/seedance-2.6': seedance26Guide({
    smallest:
      'No 480p: draft with bytedance/seedance-2.6-flash at 720p, which reads the same prompt.',
    cost: [
      measured(
        TRIED,
        '720p cost 0.255 USD a second, 4K 1.02, in any shape; 4 to 6 seconds took 2 to 4 minutes.',
      ),
      videos('1080p: worked out, 0.62 USD a second.'),
    ],
    notMeasured:
      'Lengths past 6 seconds, 1080p, the ratios beside 16:9 and 1:1 and more than 2 images are of the public list; lastFrame, x-format and audio off were tried on the Flash.',
  }),
  'bytedance/seedance-2.6-flash': seedance26Guide({
    smallest: '480p is refused: 720p is the smallest.',
    cost: [
      measured(
        TRIED,
        '720p cost 0.10 USD a second, 1080p 0.21, in any shape, with sound or without; 4 to 6 seconds took 1 to 4 minutes.',
      ),
    ],
    notMeasured:
      'Lengths past 6 seconds, the ratios beside 16:9 and 1:1 and more than 2 images are of the public list; no call has tried them.',
  }),
  'bytedance-seed/seed-tts-3-0': {
    tasks: [
      {
        task: 'speak',
        parameters: {
          text: 'The last train leaves at nine.',
          voice: 'multi_female_skye_v3_uranus_bigtts',
        },
      },
    ],
    media: {},
    own: {
      'x-instructions': [router('How the whole text is read: tone, pace, feeling.')],
      'x-speed': [router('1 when left out.')],
    },
    leftOut: [
      measured('2026-12-05', 'Without voice, multi_female_skye_v3_uranus_bigtts reads it.'),
    ],
    prompt: [
      speech(
        'text is read aloud as it is written; the model takes audio tags inside it, which the list does not name.',
      ),
    ],
    pitfalls: [
      speech(
        'When each word is said (timestamp_granularities) exists upstream; it is not offered here yet.',
      ),
    ],
    cost: [
      speech('0.00002 USD a character; a Han character counts as two.'),
      measured('2026-12-05', '3.5 seconds of speech took 0.9 seconds.'),
    ],
    notFound: [NO_LENGTH],
    notMeasured: [
      speech(
        'The voices beside multi_female_skye_v3_uranus_bigtts, x-instructions and x-speed are of the public list; no call has tried them.',
      ),
    ],
  },
  'bytedance-seed/seed-audio-1-5': {
    tasks: [
      {
        task: 'make-sound',
        parameters: {
          prompt:
            'A narrow alley at night under steady rain. [0.0s:3.0s] footsteps draw near. [3.0s:5.0s] a key turns in a lock. No music, no speech.',
        },
      },
      {
        task: 'speak',
        parameters: {
          prompt: 'A warm, unhurried voice says: "The last train leaves at nine."',
          voice: 'Skye',
        },
      },
      {
        task: 'clone-voice',
        parameters: {
          prompt: 'In the voice of the recording, calmly: "The last train leaves at nine."',
          audios: 1,
        },
      },
      {
        task: 'voice-of-picture',
        parameters: { prompt: 'The person in the picture says, amused: "You again?"', images: 1 },
      },
    ],
    media: {
      audios: [
        sound(
          'Voices to speak in, one a speaker. The prompt names them @Audio 1, @Audio 2 in the order given beside each line.',
        ),
      ],
      images: [sound('One picture of a character: the voice is made to fit it.')],
    },
    own: { 'x-speed': [router('How fast the speech goes; 1 when left out.')] },
    leftOut: [
      measured(
        '2026-12-05',
        'Without voice or references the prompt decides who speaks, or that nobody does.',
      ),
    ],
    prompt: [
      sound(
        'The prompt describes the sound; words to be spoken are written out in quotes, for the model adds none of its own.',
      ),
      script(
        'Times go before what happens in them: [1.4s:7.4s]. State the whole length, up to 6 minutes, and what must not be heard.',
      ),
    ],
    pitfalls: [
      speech(
        'A film to make sound for is not taken here: bytedance/seed-audio-1.5/video-dubbing takes one as sourceVideo.',
      ),
      speech('Whether a cloned voice is like the recording has not been judged.'),
      speech(
        'Splitting a recording is not taken here: bytedance/seed-audio-1.5/stem-separation does it.',
      ),
    ],
    cost: [
      speech('0.0025 USD a second of sound.'),
      measured('2026-12-05', '5 seconds took 8 to 15 seconds.'),
    ],
    notMeasured: [
      speech(
        'images, x-speed, the voices beside Skye and more than one recording are of the public list; no call has tried them.',
      ),
    ],
  },
}
