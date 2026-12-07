import { describe, expect, it } from 'vitest'
import type { Message } from '@omne-harness/message'
import { mediaOf } from '../src/engine/reading.ts'

const visible = { toHuman: true, toModel: true }
const ref = (key: string) => ({
  storage: 'media',
  key,
  mediaType: 'application/pdf',
  bytes: '12',
  digest: `sha256:${'a'.repeat(64)}`,
})
const message = (...blocks: readonly object[]) =>
  ({ id: 'msg_1', role: 'user', blocks }) as unknown as Message

describe('the media a take hands of each input (C209)', () => {
  it('is each content reference of the message in block order; text and inline bytes are none', () => {
    const taken = message(
      { kind: 'text', id: 't', visibility: visible, text: 'see these' },
      {
        kind: 'file',
        id: 'f',
        visibility: visible,
        ref: ref('k-1'),
        transcript: null,
        name: 'a.pdf',
      },
      { kind: 'image', id: 'i', visibility: visible, mediaType: 'image/png', inline: 'AAAA' },
      { kind: 'voice', id: 'v', visibility: visible, ref: ref('k-2'), transcript: 'hi' },
    )
    expect(mediaOf(taken)).toEqual([ref('k-1'), ref('k-2')])
  })

  it('is an empty list for a message that refers to no medium', () => {
    expect(mediaOf(message({ kind: 'text', id: 't', visibility: visible, text: 'hi' }))).toEqual([])
  })
})
