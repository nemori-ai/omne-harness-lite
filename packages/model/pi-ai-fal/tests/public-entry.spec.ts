import { expect, it } from 'vitest'
import * as root from '../src/index.ts'
import { FAL_OWNER, FAL_RECORDS, officialFalProfiles } from '../src/index.ts'

const retryPolicy = { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) }

it('exports the family, its records and its official profiles, and nothing else', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'FAL_OWNER',
    'FAL_RECORDS',
    'createFalFamily',
    'officialFalProfiles',
  ])
})

it('publishes one current image profile through the fal provider with a fixed supplier', () => {
  const profiles = officialFalProfiles({ retryPolicy })
  expect(profiles.map(profile => profile.suppliers[0].model)).toEqual([
    'fal-ai/flux/schnell',
    'fal-ai/ltx-video',
    'fal-ai/kokoro/american-english',
    'fal-ai/minimax-music/v2.6',
  ])
  const [profile] = profiles
  if (profile === undefined) throw new Error('no profile')
  expect(profiles.map(profile => profile.output)).toEqual([
    ['image'],
    ['video'],
    ['voice'],
    ['voice'],
  ])
  expect(profile.fallback).toBe(false)
  expect(profile.suppliers[0].provider).toBe('fal')
  expect(profile.suppliers[0].adoption.owner).toBe(FAL_OWNER)
  expect(FAL_RECORDS.every(record => record.route.provider === 'fal')).toBe(true)
})
