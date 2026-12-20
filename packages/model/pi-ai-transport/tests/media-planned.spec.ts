import { judgeContentBlock } from '@omne-harness/content-block'
import { describe, expect, it } from 'vitest'
import type { ModelMediaLimits } from '@omne-harness/model-contract/provider'
import { imagePlace, mediaPending, uniqueReferences, type MediaPlace } from '../src/media.ts'
import { PICTURE, pictureBlock } from './support/chat-record.ts'

function planned(widthPixels: number, heightPixels: number) {
  const judged = judgeContentBlock(
    pictureBlock('p1', undefined, { facts: { kind: 'image', widthPixels, heightPixels } }),
  )
  if (!('ok' in judged) || !('ref' in judged.ok)) throw new Error('the test built a refused block')
  const view = mediaPending()
  view.read(judged.ok)
  return view.facts.map(fact =>
    fact.kind === 'image' ? [fact.widthPixels, fact.heightPixels] : [],
  )
}

describe('an image counted before its bytes are read', () => {
  it('is counted with the sides it will be sent with, not the sides of the original', () => {
    expect(planned(640, 480)).toEqual([['640', '480']])
    expect(planned(2880, 1800)).toEqual([['2000', '1250']])
  })
})

describe('an image weighed before its bytes are read', () => {
  const reference = { ...PICTURE, bytes: '3000000' }
  const limits: ModelMediaLimits = {
    mediaTypes: ['image/png'],
    maxBytes: 4_194_304,
    image: { maxWidth: 2000, maxHeight: 2000 },
  }
  function place(facts?: object): MediaPlace {
    const judged = judgeContentBlock({
      kind: 'image',
      id: 'p1',
      visibility: { toHuman: true, toModel: true },
      ref: reference,
      transcript: null,
      ...(facts === undefined ? {} : { facts }),
    })
    if (!('ok' in judged) || !('ref' in judged.ok))
      throw new Error('the test built a refused block')
    return { path: '/messages/0/blocks/0', block: judged.ok, reference, role: 'user' }
  }
  const large = place({ kind: 'image', widthPixels: 4000, heightPixels: 3000 })

  it('weighs what it is sent as: a quarter of its bytes at half its sides, in base64 with its frame', () => {
    expect(imagePlace(large, limits)).toEqual({ ...large, limits, weight: 1_000_256 })
  })

  it('weighs all of its bytes when its sides are not told, or when no side is limited', () => {
    const unlimited = { ...limits, image: null }
    expect([imagePlace(place(), limits).weight, imagePlace(large, unlimited).weight]).toEqual([
      4_000_256, 4_000_256,
    ])
  })

  it('is sent within the shorter of the two sides the model takes', () => {
    const flat = { ...limits, image: { maxWidth: 2000, maxHeight: 1000 } }
    expect(imagePlace(large, flat).weight).toBe(250_256)
  })
})

describe('the references of a request', () => {
  it('names each one once, where it first appears', () => {
    const other = { ...PICTURE, key: 'picture-2', digest: 'e'.repeat(64) }
    const at = (reference: typeof PICTURE, id: string): MediaPlace => {
      const judged = judgeContentBlock(pictureBlock(id, reference))
      if (!('ok' in judged) || !('ref' in judged.ok))
        throw new Error('the test built a refused block')
      return { path: `/system/${id}`, block: judged.ok, reference, role: 'system' }
    }
    expect(uniqueReferences([at(PICTURE, 'a'), at(other, 'b'), at(PICTURE, 'c')])).toEqual([
      PICTURE,
      other,
    ])
  })
})
