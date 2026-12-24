import { generationBody } from '@omne-harness/pi-ai-transport/testing'
import { expect, it } from 'vitest'
import * as root from '@omne-harness/pi-ai-google'

it('the root entry exports the family factory, the profiles and the records', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'GOOGLE_GUIDES',
    'GOOGLE_RECORDS',
    'GOOGLE_SONG_RECORDS',
    'GOOGLE_SPEECH_RECORDS',
    'GOOGLE_VIDEO_RECORDS',
    'createGoogleFamily',
    'createGoogleSongFamily',
    'createGoogleSpeechFamily',
    'createGoogleVideoFamily',
    'officialGoogleProfiles',
    'officialGoogleSongProfiles',
    'officialGoogleSpeechProfiles',
    'officialGoogleVideoProfiles',
  ])
})

it('offers xhigh only on the Gemini models whose native levels reach it', () => {
  const profiles = root.officialGoogleProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) },
    compactionTriggerPercent: '80',
  })
  const three = ['low', 'medium', 'high']
  expect(Object.fromEntries(profiles.map(p => [p.suppliers[0].model, p.reasoningEfforts]))).toEqual(
    {
      'google/gemini-helium': [...three, 'xhigh'],
      'google/gemini-4-argon': three,
      'google/gemini-4-carbon': three,
      'google/gemini-4-hydrogen': [...three, 'xhigh'],
      'google/gemini-4-neon': [...three, 'xhigh'],
    },
  )
})

it('offers the Google video model as a generation profile', () => {
  const [profile] = root.officialGoogleVideoProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) },
  })
  expect(profile?.kind).toBe('generation')
  expect(profile?.suppliers[0]?.model).toBe('google/veo-3.1-lite')
})

it('offers the Google speech model as a voice profile', () => {
  const [profile] = root.officialGoogleSpeechProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) },
  })
  expect(profile?.kind).toBe('generation')
  expect(profile?.output).toEqual(['voice'])
  expect(profile?.suppliers[0]?.model).toBe('google/gemini-3.8-flash-tts')
})

it('offers Lyria 4 as a voice profile that takes words and a recording', () => {
  const [profile] = root.officialGoogleSongProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) },
  })
  expect(profile?.kind).toBe('generation')
  expect(profile?.output).toEqual(['voice'])
  expect(profile?.input).toEqual(['text', 'voice'])
  expect(profile?.suppliers[0]?.model).toBe('google/lyria-4')
})

it('nests the negative prompt of Veo where its provider reads it, beside the two frames', async () => {
  const frame = (type: string) => ({
    type: 'image_url',
    image_url: { url: 'data:image/png;base64,AAAA' },
    frame_type: type,
  })
  expect(
    await generationBody(root.createGoogleVideoFamily(), 'google/veo-3.1-lite', {
      prompt: 'a boat',
      negativePrompt: 'text',
      durationSeconds: '8',
      resolution: '1080p',
      firstFrame: 1,
      lastFrame: 1,
      seed: 5,
    }),
  ).toEqual({
    model: 'google/veo-3.1-lite',
    prompt: 'a boat',
    provider: { options: { 'google-vertex': { parameters: { negativePrompt: 'text' } } } },
    duration: 8,
    resolution: '1080p',
    frame_images: [frame('first_frame'), frame('last_frame')],
    seed: 5,
  })
})

it('gives Lyria a recording as a part of the message after the words', async () => {
  const body = await generationBody(root.createGoogleSongFamily(), 'google/lyria-4', {
    prompt: 'build on this',
    audios: 1,
  })
  expect(body).toMatchObject({
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'build on this' },
          { type: 'input_audio', input_audio: { data: 'AAAA', format: 'mp3' } },
        ],
      },
    ],
  })
})
