import {
  NO_LENGTH,
  documented,
  measured,
  type GenerationGuides,
} from '@omne-harness/pi-ai-transport/family-kit'

const READ = '2026-12-24'
const veo = documented('https://ai.google.dev/gemini-api/docs/veo', READ)
const videos = documented('https://openrouter.ai/api/v1/videos/models', READ)
const options = documented(
  'https://openrouter.ai/docs/cookbook/video-generation/provider-specific-video-options.md',
  READ,
)
const guide = documented('https://openrouter.ai/docs/guides/overview/multimodal/tts.md', READ)
const tts = documented('https://ai.google.dev/gemini-api/docs/speech-generation', READ)
const speech = documented('https://openrouter.ai/api/v1/audio/speech/models', READ)
const music = documented('https://ai.google.dev/gemini-api/docs/music-generation', READ)
const songs = documented('https://ai.google.dev/gemini-api/docs/lyria-prompt-guide', READ)

export const GOOGLE_GUIDES: GenerationGuides = {
  'google/veo-3.1-lite': {
    tasks: [
      {
        task: 'text-to-video',
        parameters: {
          prompt: 'Close-up: a paper boat drifts across a rain puddle, soft rain, distant thunder.',
          negativePrompt: 'text, subtitles',
          durationSeconds: '4',
          resolution: '720p',
          aspectRatio: '16:9',
          audio: true,
        },
      },
      {
        task: 'frames-to-video',
        parameters: {
          prompt: 'The boat turns slowly and stops at the kerb.',
          durationSeconds: '8',
          resolution: '1080p',
          firstFrame: 1,
          lastFrame: 1,
        },
      },
    ],
    media: {
      firstFrame: [veo('The film opens on it.')],
      lastFrame: [veo('The film ends on it and moves from the first one to it.')],
    },
    own: {
      'x-rewritePrompt': [
        options(
          'true lets the maker rewrite the prompt before it is used; false keeps your words.',
        ),
      ],
    },
    leftOut: [
      veo('Without resolution the film is 720p.'),
      videos('Sound is made unless audio is false, and costs more.'),
    ],
    prompt: [
      veo(
        'The model takes 1,024 tokens of prompt; what becomes of more is not said, so stay under it.',
      ),
      veo(
        'Only English is fully supported. Speech in quotes, with who says it and how; name sounds and ambience.',
      ),
      options(
        'What must not be in it goes into negativePrompt, as a list of things: "blurry, low quality".',
      ),
    ],
    pitfalls: [veo('References to follow and going on with a film are not in this model.')],
    cost: [
      videos('A second: 0.05 USD with sound and 0.03 without at 720p, 0.08 and 0.05 at 1080p.'),
      veo('11 seconds to 6 minutes.'),
    ],
    notMeasured: [
      videos(
        '1080p, aspectRatio, both frames, seed, negativePrompt and x-rewritePrompt are of the public lists; no call has tried them.',
      ),
      veo('That 1080p lasts 8 seconds only is said of the interface of the maker.'),
    ],
    notFound: ['Whether the prompt is rewritten when x-rewritePrompt is left out.'],
  },
  'google/gemini-3.8-flash-tts': {
    tasks: [
      {
        task: 'speak',
        parameters: {
          text: '<sigh> The last train leaves at nine. <short pause> Come on.',
          voice: 'Kore',
        },
      },
    ],
    media: {},
    own: {
      'x-instructions': [
        guide(
          'How the whole text is said: "warm and friendly", "tired, yawning". It is not read aloud.',
        ),
      ],
    },
    leftOut: [],
    prompt: [
      tts(
        'text is a transcript, read word for word. Only sounds and pauses go inside it, in angle brackets: <laugh>, <sigh>, <breath>, <short pause>, <long pause>.',
      ),
    ],
    pitfalls: [
      tts(
        'A direction such as "sadly:" written in text is read aloud: write it in x-instructions.',
      ),
      guide(
        'Lines of several speakers in one call exist upstream; they are not offered here yet: make each line apart.',
      ),
    ],
    cost: [
      speech('0.0000005 USD a token of text and 0.000009 a token of sound.'),
      measured('2026-12-02', 'A sentence took 2.8 seconds.'),
    ],
    notMeasured: [
      speech(
        'The voices beside Kore and x-instructions are of the public list; no call has tried them.',
      ),
    ],
    notFound: ['Which voice reads when none is given.', NO_LENGTH],
  },
  'google/lyria-4': {
    tasks: [
      {
        task: 'make-music',
        parameters: {
          prompt:
            'A 2-minute warm folk song, acoustic guitar and fiddle, female alto. [Intro] -> [Verse] -> [Chorus] -> [Outro]',
          lyrics: '[Verse]\nMorning light on the river\n[Chorus]\nWe walk (we walk) slowly home',
        },
      },
      {
        task: 'music-from-recording',
        parameters: {
          prompt:
            'Arrange a full band around this guitar track; keep its timeline. Instrumental, no vocals.',
          audios: 1,
        },
      },
    ],
    media: {
      audios: [
        music(
          'One instrumental MP3 or WAV of 3 to 307 seconds. "A new song inspired by it" takes its style alone; "build around, remix, extend or add vocals to it" keeps its timeline.',
        ),
      ],
    },
    leftOut: [
      songs('Without lyrics the model writes and sings its own: say "instrumental" for none.'),
    ],
    prompt: [
      music(
        'The prompt sets the length, 45 seconds to 5 minutes: "a 2-minute song", or times: "the chorus at 0:22".',
      ),
      songs(
        'Genre first, then instruments and the singer. Sections in brackets; backing vocals in parentheses.',
      ),
    ],
    pitfalls: [
      music('A recording with singing, speech or humming in it is refused.'),
      measured(
        '2026-12-16',
        'It writes a title and a plan beside the song; only the song comes back.',
      ),
    ],
    cost: [music('0.10 USD a song, however long.')],
    notMeasured: [music('audios and seed are of the public lists; no call has tried them.')],
    notFound: [NO_LENGTH],
  },
}
