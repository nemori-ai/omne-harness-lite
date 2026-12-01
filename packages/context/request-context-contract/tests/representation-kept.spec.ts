import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'
import { freezeMessage } from '../src/frozen-messages.js'
import {
  chooseRepresentations,
  type NativeCapability,
  type RepresentationResult,
} from '../src/representation.js'

const visibility = { toHuman: true, toModel: true }
const ID = 'msg_0123456789abcdefghjkmnpqr'

function message(n: number, text: string): Message {
  const judged = judgeMessage({
    id: `${ID}${String(n)}`,
    role: 'user',
    blocks: [{ kind: 'text', id: `t${String(n)}`, visibility, text }],
  })
  if (!('ok' in judged)) throw new Error(`the fixture is no message: ${judged.rejected}`)
  return judged.ok
}

const TEXT: NativeCapability = { input: ['text'] }
const VISION: NativeCapability = { input: ['text', 'image'] }
const policy = createScriptedRepresentationPolicy()

function messagesOf(result: RepresentationResult): readonly Message[] {
  if (result.kind !== 'chosen') throw new Error(`not chosen: ${JSON.stringify(result)}`)
  return result.messages
}

describe('a frozen message chooses once under one policy and one capability', () => {
  it('gives the very message it chose before, and the same choices', () => {
    const history = [freezeMessage(message(0, 'one')), freezeMessage(message(1, 'two'))]
    const first = chooseRepresentations({ messages: history, capability: TEXT, policy })
    const again = chooseRepresentations({ messages: history, capability: TEXT, policy })
    messagesOf(again).forEach((chosen, at) => expect(chosen).toBe(messagesOf(first)[at]))
    expect(again).toEqual(first)
  })

  it('chooses anew for another capability or another policy, and answers as it answered first', () => {
    const history = [freezeMessage(message(0, 'one'))]
    const text = messagesOf(chooseRepresentations({ messages: history, capability: TEXT, policy }))
    const vision = chooseRepresentations({ messages: history, capability: VISION, policy })
    expect(messagesOf(vision)[0]).not.toBe(text[0])
    const fresh = chooseRepresentations({
      messages: [message(0, 'one')],
      capability: VISION,
      policy,
    })
    expect(vision).toEqual(fresh)
    const other = createScriptedRepresentationPolicy()
    const otherIdentity = { ...other, identity: { ...other.identity, digest: 'another' } }
    const underOther = chooseRepresentations({
      messages: history,
      capability: TEXT,
      policy: otherIdentity,
    })
    expect(messagesOf(underOther)[0]).not.toBe(text[0])
  })

  it('keeps nothing for a message that is not frozen', () => {
    const history = [message(0, 'one')]
    const first = messagesOf(chooseRepresentations({ messages: history, capability: TEXT, policy }))
    const again = messagesOf(chooseRepresentations({ messages: history, capability: TEXT, policy }))
    expect(again[0]).not.toBe(first[0])
    expect(again).toEqual(first)
  })

  it('freezes what it chose all the way down', () => {
    const chosen = messagesOf(
      chooseRepresentations({
        messages: [freezeMessage(message(0, 'one'))],
        capability: TEXT,
        policy,
      }),
    )[0]
    expect(Object.isFrozen(chosen)).toBe(true)
    expect(Object.isFrozen(chosen?.blocks)).toBe(true)
    expect(Object.isFrozen(chosen?.blocks[0])).toBe(true)
  })

  it('does not hand on a message the judge refuses', () => {
    const refused = { ...message(0, 'one'), role: 'nobody' } as unknown as Message
    expect(() => chooseRepresentations({ messages: [refused], capability: TEXT, policy })).toThrow(
      'Representation policy produced an invalid message: message',
    )
  })
})
