import { NO_CONTRIBUTION } from '@omne-harness/drb-contract'
import { describe, expect, it } from 'vitest'
import { ASKER, mediaWorld, object, PICTURE, REFERENCE, ROLE } from './world.ts'

const NOT_FOUND = 'no such media object, or you may not see it'
const DRB = 'drb_1' as never

describe('recognising a media object', () => {
  it.each([
    ['a picture by its size', PICTURE, '图片 image/png 800×600', '图片 image/png 800×600'],
    [
      'a named file by its name',
      { kind: 'found', mediaType: 'application/pdf', facts: { kind: 'file' }, name: 'brief.pdf' },
      'brief.pdf',
      '文件 application/pdf',
    ],
    [
      'a voice by its length',
      {
        kind: 'found',
        mediaType: 'audio/ogg',
        facts: { kind: 'voice', durationMs: 4400, sampleRate: 16000, channels: 1 },
      },
      '语音 audio/ogg 4 秒',
      '语音 audio/ogg 4 秒',
    ],
  ] as const)('finds %s', async (_, look, title, text) => {
    const world = mediaWorld(look)
    expect(await world.kind.resolve(object(), ASKER)).toEqual({
      state: 'found',
      title,
      describe: text,
    })
    expect(await world.kind.availability(object(), ASKER)).toEqual({ state: 'ready' })
    expect(world.asked).toEqual([REFERENCE, REFERENCE])
  })

  it('names no member with a scope, and asks nothing', async () => {
    const world = mediaWorld()
    expect(await world.kind.resolve(object(REFERENCE, 'x'), ASKER)).toEqual({ state: 'not-found' })
    expect(world.asked).toEqual([])
  })

  it('gives one answer for an object that is not there, of another tenant or being deleted', async () => {
    const world = mediaWorld({ kind: 'not-found' })
    expect(await world.kind.resolve(object(), ASKER)).toEqual({ state: 'not-found' })
    expect(await world.kind.availability(object(), ASKER)).toEqual({
      state: 'unavailable',
      reason: NOT_FOUND,
    })
  })

  it.each([
    [{ kind: 'unavailable', reason: 'media is not there' } as const, 'media is not there'],
    [new Error('boom'), 'media could not be asked: boom'],
  ])('says the basis is unavailable when media cannot be read', async (answer, reason) => {
    const world = mediaWorld(answer)
    const unread = { state: 'basis-unavailable', reason }
    expect(await world.kind.resolve(object(), ASKER)).toEqual(unread)
    expect(await world.kind.availability(object(), ASKER)).toEqual(unread)
    expect(await world.kind.settle(object(), 'wake', DRB, ASKER)).toEqual({
      state: 'done',
      verified: false,
      note: reason,
    })
  })
})

describe('what can be done with a media object, its changes and its settling', () => {
  it('offers no operation, can only be read again, and brings a session nothing', async () => {
    const world = mediaWorld()
    expect(await world.kind.operations(object(), ROLE, ASKER)).toEqual({
      state: 'unsupported',
      reason:
        'a media object is seen where it is shown, on the DRB page and on the canvas; no command reads one by its reference',
    })
    expect(await world.kind.changes(object(), ASKER)).toEqual({
      state: 'query-only',
      how: 'show reads it again; the bytes of a media object never change',
    })
    expect(await world.kind.contributes(object(), ASKER)).toEqual(NO_CONTRIBUTION)
    expect(world.asked).toEqual([])
  })

  it('has nothing to settle, and on waking says whether it could be read', async () => {
    const world = mediaWorld()
    for (const event of ['sleep', 'release', 'delete'] as const)
      expect(await world.kind.settle(object(), event, DRB, ASKER)).toEqual({ state: 'done' })
    expect(world.asked).toEqual([])
    expect(await world.kind.settle(object(), 'wake', DRB, ASKER)).toEqual({
      state: 'done',
      verified: true,
    })
  })
})
