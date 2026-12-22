import { VIDEO_DEADLINE_MS, type GenerationRecord } from '@omne-harness/pi-ai-transport/family-kit'

export const BYTEDANCE_IMAGES_OWNER = '@omne-harness/pi-ai-bytedance/images'
export const BYTEDANCE_VIDEOS_OWNER = '@omne-harness/pi-ai-bytedance/videos'
export const BYTEDANCE_SPEECH_OWNER = '@omne-harness/pi-ai-bytedance/speech'

export const BYTEDANCE_IMAGES_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'bytedance-seed/seedream-5-5',
    revision: '2',
    route: { provider: 'openrouter', model: 'bytedance-seed/seedream-5-5' },
    status: 'current',
    generation: {
      output: 'image',
      maxProducts: '1',
      parameters: [
        // The length is a coarse guard of this record's own, not a measured ceiling of the model.
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
        {
          name: 'aspectRatio',
          required: false,
          value: { kind: 'choice', values: ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] },
        },
        { name: 'resolution', required: false, value: { kind: 'choice', values: ['1K', '2K'] } },
        {
          name: 'images',
          required: false,
          value: { kind: 'media', modality: 'image', max: '10', maxBytes: '10485760' },
        },
      ],
      wire: {
        prompt: { field: 'prompt' },
        aspectRatio: { field: 'aspect_ratio' },
        resolution: { field: 'resolution' },
        images: {
          field: 'input_references',
          media: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp'] },
        },
      },
      framing: 'whole',
    },
    profile: {
      evidence:
        "OpenRouter images interface, measured 2026-12-05 (probes S1, S2, S3): prompt, resolution 1K and aspect_ratio 1:1 answer 200 after 18 to 24 seconds with one whole application/json body, with or without stream true: data holds one base64 PNG with its media type, usage reports 4096 image tokens and cost 0.02, and the response header x-generation-id names the request. An aspect ratio outside the list answers 400 at once. The other ratios and 2K are read from the images model list (supports_streaming false), not measured. Measured 2026-12-08 (S1–S4): input_references of one JPEG, of two images (512 square and 2560 by 1720) and of one WebP answer 200 whole in 13 to 18 seconds; each input image adds 0.008 to the cost (0.028 for one, 0.036 for two); the output used the given images; a broken data address answers 400 at once. The 10 images and the 10 MiB each are read from the images model list and kept as this record's own guard, not measured.",
    },
  },
]

export const BYTEDANCE_VIDEOS_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'bytedance/seedance-2.5',
    revision: '3',
    route: { provider: 'openrouter', model: 'bytedance/seedance-2.5' },
    status: 'current',
    generation: {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
        {
          name: 'durationSeconds',
          required: true,
          value: { kind: 'choice', values: ['4', '5', '6', '8', '10'] },
        },
        {
          name: 'resolution',
          required: false,
          value: { kind: 'choice', values: ['480p', '720p', '1080p'] },
        },
        {
          name: 'aspectRatio',
          required: false,
          value: { kind: 'choice', values: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] },
        },
        { name: 'audio', required: false, value: { kind: 'switch' } },
        {
          name: 'firstFrame',
          required: false,
          value: { kind: 'media', modality: 'image', max: '1', maxBytes: '10485760' },
        },
        {
          name: 'lastFrame',
          required: false,
          value: { kind: 'media', modality: 'image', max: '1', maxBytes: '10485760' },
        },
      ],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration', numeric: true },
        resolution: { field: 'resolution' },
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio' },
        firstFrame: {
          field: 'frame_images',
          media: { mediaTypes: ['image/png', 'image/jpeg'], frame: 'first_frame' },
        },
        lastFrame: {
          field: 'frame_images',
          media: { mediaTypes: ['image/png', 'image/jpeg'], frame: 'last_frame' },
        },
      },
    },
    profile: {
      evidence:
        'OpenRouter videos interface, measured 2026-12-05 (probes V1, V2): duration 4, resolution 480p and aspect_ratio 16:9, with generate_audio false and true, answer 202 in 2 to 3 seconds with id and polling_url, the body led by blank keep-alive lines; the status goes in_progress then completed in about 100 seconds; the finished answer names one unsigned_urls entry on openrouter.ai and no urls, and usage.cost 0.415481 for each. The other durations, resolutions and ratios are read from the videos model list, not measured. Measured 2026-12-08 (V1–V3): frame_images with a JPEG first_frame, and with a JPEG first_frame and a PNG last_frame (a 2.4 MB request), answer 202 within 2 and 12 seconds and complete in about 100 seconds at cost 0.41516 each, the video opening on the given image; a broken data address answers 400 at once with no job. WebP frames are not measured, so a WebP is asked of media as PNG or JPEG.',
    },
  },
  {
    name: 'bytedance/seedance-2.5-flash',
    revision: '2',
    route: { provider: 'openrouter', model: 'bytedance/seedance-2.5-flash' },
    status: 'current',
    generation: {
      output: 'video',
      maxProducts: '1',
      deadlineMs: VIDEO_DEADLINE_MS,
      parameters: [
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
        {
          name: 'durationSeconds',
          required: true,
          value: { kind: 'integer', min: '4', max: '30' },
        },
        {
          name: 'resolution',
          required: false,
          value: { kind: 'choice', values: ['480p', '720p'] },
        },
        {
          name: 'aspectRatio',
          required: false,
          value: { kind: 'choice', values: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'] },
        },
        { name: 'audio', required: false, value: { kind: 'switch' } },
        {
          name: 'firstFrame',
          required: false,
          value: { kind: 'media', modality: 'image', max: '1', maxBytes: '10485760' },
        },
        {
          name: 'lastFrame',
          required: false,
          value: { kind: 'media', modality: 'image', max: '1', maxBytes: '10485760' },
        },
      ],
      wire: {
        prompt: { field: 'prompt' },
        durationSeconds: { field: 'duration' },
        resolution: { field: 'resolution' },
        aspectRatio: { field: 'aspect_ratio' },
        audio: { field: 'generate_audio' },
        firstFrame: {
          field: 'frame_images',
          media: { mediaTypes: ['image/jpeg'], frame: 'first_frame' },
        },
        lastFrame: {
          field: 'frame_images',
          media: { mediaTypes: ['image/jpeg'], frame: 'last_frame' },
        },
      },
    },
    profile: {
      evidence:
        'OpenRouter videos interface, measured 2026-12-16 (probe V1): prompt, duration 4, resolution 480p, aspect_ratio 16:9, generate_audio false and frame_images with one JPEG first_frame as a data address answer 202 with id and polling_url; the job completes in 32 seconds with one unsigned_urls entry, an 854x480 mp4 of 4.04 seconds without sound that opens on the given image, and usage.cost 0.27181. The durations 4 to 30, 720p, the other ratios and the last frame are read from the videos model list, not measured; a last frame is written as the measured first frame is, with frame_type last_frame.',
    },
  },
]

export const BYTEDANCE_SPEECH_RECORDS: readonly GenerationRecord[] = [
  {
    name: 'bytedance-seed/seed-tts-3-0',
    revision: '1',
    route: { provider: 'openrouter', model: 'bytedance-seed/seed-tts-3-0' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        // The length is a coarse guard of this record's own, not a measured ceiling of the model.
        { name: 'text', required: true, value: { kind: 'text', maxLength: '4096' } },
        {
          name: 'voice',
          required: false,
          value: {
            kind: 'choice',
            values: [
              'multi_female_skye_v3_uranus_bigtts',
              'multi_male_ryan_v3_uranus_bigtts',
              'multi_female_xinwenjieshuonv_v3_uranus_bigtts',
            ],
          },
        },
      ],
      wire: { text: { field: 'input' }, voice: { field: 'voice' } },
      fixed: { voice: 'multi_female_skye_v3_uranus_bigtts', response_format: 'mp3' },
    },
    profile: {
      evidence:
        'OpenRouter speech interface, measured 2026-12-05 (probes T1, T2, T3): without voice the request answers 400, an explicit voice is required; with voice multi_female_skye_v3_uranus_bigtts and response_format mp3 it answers 200 in 0.9 seconds with audio/mpeg bytes, MPEG-2 Layer III at 24 kHz mono, 3.48 seconds; wav answers a RIFF whose sizes read 0xFFFFFFFF. The answer header X-Generation-Id names the request and GET /api/v1/generation reports total_cost 0.00096. The two other voices are read from the speech model list, not measured.',
    },
  },
  {
    name: 'bytedance-seed/seed-audio-1-5',
    revision: '2',
    route: { provider: 'openrouter', model: 'bytedance-seed/seed-audio-1-5' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '4096' } },
        { name: 'voice', required: false, value: { kind: 'choice', values: ['Skye'] } },
        {
          name: 'audios',
          required: false,
          value: { kind: 'media', modality: 'voice', max: '3', maxBytes: '15728640' },
        },
      ],
      wire: {
        prompt: { field: 'input' },
        voice: { field: 'voice' },
        audios: {
          field: 'input_references',
          media: { mediaTypes: ['audio/mpeg'], entry: 'input_audio' },
        },
      },
      fixed: { response_format: 'mp3' },
    },
    profile: {
      evidence:
        'OpenRouter speech interface, measured 2026-12-05 (probes A1, A2, A3): a prompt for five seconds of piano without response_format answers headerless audio/pcm at 24 kHz stereo; with response_format mp3 it answers 200 in 8 to 15 seconds with audio/mpeg, MPEG-1 Layer III at 44.1 kHz stereo, whose first frame is an Info frame of 193 frames (5.04 seconds); voice Skye reads a sentence. X-Generation-Id names the request and GET /api/v1/generation reports total_cost 0.0125 for five seconds. Measured 2026-12-16 (probe P2g): input_references with one input_audio part holding a 7.9 second MP3 as a data address, and an input asking to read a sentence in that voice, answer 200 in 23 seconds with 5.7 seconds of audio/mpeg; a transcription of it is the sentence asked; total_cost 0.0149. Up to three parts and the 15 MiB each are read from the speech guide and the endpoint list (supports_multiple_audio_references), not measured; whether the voice matches the recording is not measured.',
    },
  },
]
