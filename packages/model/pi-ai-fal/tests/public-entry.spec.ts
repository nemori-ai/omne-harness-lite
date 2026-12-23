import { expect, it } from 'vitest'
import * as root from '../src/index.ts'
import { FAL_OWNER, FAL_RECORDS, officialFalProfiles } from '../src/index.ts'

const retryPolicy = { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) }

it('exports the family, its records and its official profiles, and nothing else', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'FAL_GUIDES',
    'FAL_OWNER',
    'FAL_RECORDS',
    'createFalFamily',
    'officialFalProfiles',
  ])
})

it('publishes a current profile per record through the fal provider with a fixed supplier, taking the inputs its media parameters name', () => {
  const profiles = officialFalProfiles({ retryPolicy })
  const shown = profiles.map(profile => [
    profile.suppliers[0].model,
    profile.output.join(),
    profile.input.join(),
  ])
  expect(shown).toEqual([
    ['fal-ai/flux/schnell', 'image', 'text'],
    ['fal-ai/ltx-video', 'video', 'text'],
    ['fal-ai/kokoro/american-english', 'voice', 'text'],
    ['fal-ai/minimax-music/v2.6', 'voice', 'text'],
    ['kling/v4.5-preview/text-to-video', 'video', 'text'],
    ['kling/v4.5-preview/image-to-video', 'video', 'text,image'],
    ['pixverse/v7/text-to-video', 'video', 'text'],
    ['pixverse/v7/image-to-video', 'video', 'text,image'],
    ['sand-ai/magi-2/text-to-video', 'video', 'text'],
    ['sand-ai/magi-2/image-to-video', 'video', 'text,image'],
    ['sand-ai/magi-2/reference-to-video', 'video', 'text,image,voice,video'],
    ['alibaba/happy-wan/reference-to-video', 'video', 'text,image,voice,video'],
    ['alibaba/happy-wan/edit-video', 'video', 'text,image,voice,video'],
    ['alibaba/happy-wan/extend-video', 'video', 'text,video'],
    ['descript/lipsync/v2.5', 'video', 'text,voice,video'],
    ['bytedance/seed-audio-1.5/video-translation', 'video', 'text,video'],
    ['bytedance/seed-audio-1.5/video-dubbing', 'voice', 'text,voice,video'],
    ['bytedance/seed-audio-1.5/stem-separation', 'voice', 'text,voice'],
  ])
  for (const profile of profiles) {
    expect(profile.fallback).toBe(false)
    expect(profile.suppliers[0].provider).toBe('fal')
    expect(profile.suppliers[0].adoption.owner).toBe(FAL_OWNER)
  }
  expect(FAL_RECORDS.every(record => record.route.provider === 'fal')).toBe(true)
})

it('uploads every medium of the media records first, and writes none into the request', () => {
  for (const record of FAL_RECORDS)
    for (const wire of Object.values(record.generation.wire))
      if (wire?.media !== undefined) expect(wire.media.delivery).toBe('upload')
})
