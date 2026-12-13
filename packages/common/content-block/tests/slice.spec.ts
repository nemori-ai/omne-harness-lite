import { expect, it } from 'vitest'
import { judgeContentBlock } from '@omne-harness/content-block'

const visibility = { toHuman: true, toModel: true }
const video = {
  storage: 'media',
  key: 'k-video',
  mediaType: 'video/mp4',
  bytes: '4183020',
  digest: 'sha256:video',
}
const frame = {
  storage: 'media',
  key: 'k-frame',
  mediaType: 'image/jpeg',
  bytes: '20480',
  digest: 'sha256:frame',
}
const cut = (extra: Record<string, unknown>) => ({
  kind: 'image',
  id: 'f1',
  visibility,
  ref: frame,
  transcript: null,
  ...extra,
})

it.each([
  [{ of: video, at: { start: 12.5, end: 12.5 } }],
  [{ of: video, at: { start: 0, end: 30 } }],
])('a reference block may say which medium and which interval it was cut from: %j', slice => {
  expect(judgeContentBlock(cut({ slice }))).toEqual({ ok: cut({ slice }) })
})

it('a reference block that was not cut from anything has no slice key', () => {
  const judged = judgeContentBlock(cut({}))
  expect('ok' in judged && Object.hasOwn(judged.ok, 'slice')).toBe(false)
})

it('copies the source reference instead of keeping the caller object', () => {
  const of = { ...video }
  const judged = judgeContentBlock(cut({ slice: { of, at: { start: 1, end: 2 } } }))
  if (!('ok' in judged) || !('ref' in judged.ok) || judged.ok.slice === undefined)
    throw new Error('expected a slice')
  of.key = 'changed'
  expect(judged.ok.slice.of.key).toBe('k-video')
})

it.each([
  [null],
  [{ of: video }],
  [{ at: { start: 1, end: 2 } }],
  [{ of: video, at: { start: 3, end: 2 } }],
  [{ of: video, at: { start: -1, end: 2 } }],
  [{ of: video, at: { start: 1, end: Number.POSITIVE_INFINITY } }],
  [{ of: video, at: { start: '1', end: 2 } }],
  [{ of: video, at: { start: 1, end: 2, fps: 1 } }],
  [{ of: { ...video, digest: '' }, at: { start: 1, end: 2 } }],
  [{ of: video, at: { start: 1, end: 2 }, by: 'Video' }],
])('refuses a slice that is not a source and an interval: %j', slice => {
  expect(judgeContentBlock(cut({ slice }))).toEqual({ rejected: 'slice' })
})
