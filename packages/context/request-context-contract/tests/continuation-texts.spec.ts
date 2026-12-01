import { afterEach, describe, expect, it, vi } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import type * as M from '@omne-harness/model-contract'
import { judgeModelMessage } from '@omne-harness/model-contract/provider'
import { canonical, digestOfText } from '../src/internal.js'
import { continuationFacts, lineageFor, messageTexts } from '../src/model-input.js'
import type { AdoptedRequestFact, ContinuationBasis, SelectedModel } from '../src/values.js'
import { callId, must, tenantOf, text } from './fixtures.js'

afterEach(() => {
  vi.restoreAllMocks()
})

const access = { principal: 'p', tenant: tenantOf() }

function user(n: number, said = `said ${String(n)}`): Message {
  const judged = judgeMessage({
    role: 'user',
    id: 'msg_' + String(n).padStart(22, 'u'),
    blocks: [text(`block-${String(n)}`, said)],
  })
  if ('rejected' in judged) throw new Error('user fixture')
  return judged.ok
}

const history = { target: 't', epoch: 'epoch:1', upper: '9' } as never
const projection = { owner: 'o', name: 'projection', revision: '1', digest: 'd' }
const selection = {
  parameters: [],
  replay: 'on',
  profile: { adoption: projection, revision: '1' },
} as unknown as SelectedModel
const evidence = (record: string) => ({ owner: 'o', record, revision: '1', digest: `d-${record}` })

const assembledOf = (messages: readonly Message[]) =>
  ({ system: [], messages, tools: [] }) as unknown as M.AssembledModelInput

function factsOf(messages: readonly Message[]) {
  const assembled = assembledOf(messages)
  const texts = messageTexts(messages)
  return { texts, facts: continuationFacts(history, selection, assembled, projection, texts) }
}

function adoptedAfter(messages: readonly Message[]): AdoptedRequestFact {
  const call = { tenant: access.tenant, call: callId('before') }
  const fixed = evidence('fixed')
  const basis: ContinuationBasis = { ...factsOf(messages).facts, call, fixed }
  return { call, committed: fixed, continuation: basis } as unknown as AdoptedRequestFact
}

// The definition: a chain over the canonical text of each message, so a prefix has its own digest.
function chainOf(messages: readonly Message[]): string {
  let previous = digestOfText('visibility/2')
  for (const message of messages) previous = digestOfText(`${previous},${canonical(message)}`)
  return previous
}

describe('the texts of the messages of a request', () => {
  it('give the evidence of what the request shows the digest its definition gives', () => {
    const messages = [user(1), user(2), user(3)]
    expect(factsOf(messages).facts.visibility.digest).toBe(chainOf(messages))
    expect(factsOf([]).facts.visibility.digest).toBe(chainOf([]))
    expect(messageTexts(messages)[1]).toBe(chainOf(messages.slice(0, 2)))
  })

  it.each([
    [[]],
    [['one']],
    [['one', 'two', 'three']],
    [['x', 'same', 'same', 'a longer thing said', '"quoted", and, commas']],
  ])('give judged messages the chain their plain copies give, request after request: %j', said => {
    const plain = said.map((words, at) => user(at, words))
    const judged = plain.map(message => must(judgeModelMessage(message)))
    for (let upto = 0; upto <= plain.length; upto += 1) {
      expect(messageTexts(judged.slice(0, upto))).toEqual(
        messageTexts(structuredClone(plain.slice(0, upto))),
      )
      expect(messageTexts(judged.slice(0, upto))).toEqual(messageTexts(judged.slice(0, upto)))
    }
  })

  it('write each judged message once, request after request', () => {
    const judged = [user(1), user(2), user(3)].map(message => must(judgeModelMessage(message)))
    const read = vi.spyOn(Object, 'entries')
    const first = messageTexts(judged)
    expect(messageTexts(judged)).toEqual(first)
    expect(messageTexts(judged.slice(0, 2))).toEqual(first.slice(0, 2))
    for (const message of judged)
      expect(read.mock.calls.filter(([of]) => of === message)).toHaveLength(1)
  })

  it('read a message that is not judged afresh: a changed message gives changed texts', () => {
    const plain = structuredClone([user(1), user(2)])
    const before = messageTexts(plain)
    const block = plain[1]?.blocks[0] as { text: string } | undefined
    if (block === undefined) throw new Error('fixture')
    block.text = 'changed'
    expect(messageTexts(plain)[1]).not.toBe(before[1])
  })

  it('tell a request that begins with the one before from one whose beginning changed', () => {
    const before = [user(1), user(2)]
    const adopted = adoptedAfter(before)
    const continuing = [...before, user(3)]
    const lineage = (messages: readonly Message[]) =>
      lineageFor(access, [], messages, { adopted, ...factsOf(messages) })
    expect(lineage(continuing)).toEqual({ continues: callId('before') })
    expect(lineage([user(1), user(2, 'said otherwise'), user(3)])).toEqual({})
    expect(lineage([user(1)])).toEqual({})
  })

  it('are written once for the evidence and the check together', () => {
    const before = [user(1), user(2)]
    const adopted = adoptedAfter(before)
    const messages = [...before, user(3)]
    const read = vi.spyOn(Object, 'entries')
    const made = factsOf(messages)
    expect(lineageFor(access, [], messages, { adopted, ...made })).toHaveProperty('continues')
    for (const message of messages)
      expect(read.mock.calls.filter(([of]) => of === message)).toHaveLength(1)
  })
})
