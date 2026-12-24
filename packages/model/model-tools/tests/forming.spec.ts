import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import { formNamedChat, readOutputSchema, REASONING_EFFORTS } from '@omne-harness/model-contract'
import { requestOf } from '../src/forming.ts'
import { modelsParameterCodec, type ModelsCallSource } from '../src/index.ts'
import { TENANT } from './world.ts'

const OWNER = '@omne-harness/model-tools'
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const profile = { definition: { kind: 'llm', input: ['text'], representation: 'rep' } }

type Seen = { resolve: unknown[]; prepare: unknown[] }
function sourceOf(over: Partial<ModelsCallSource> = {}, seen: Seen = { resolve: [], prepare: [] }) {
  const noting = (key: keyof Seen, answer: unknown) => (input: unknown) => {
    seen[key].push(input)
    return Promise.resolve(answer)
  }
  const resolved = succeed({ kind: 'resolved', profile, selectable: true, reasons: [] })
  return {
    principal: 'agent',
    tenant: TENANT,
    call: 'tcall_one',
    byProgram: false,
    profiles: () => ({ resolve: noting('resolve', resolved) }),
    requirement: { modalities: ['text'], source: {} },
    runtime: () => undefined,
    requests: () => ({ prepare: noting('prepare', succeed({ kind: 'llm' })) }),
    decisions: () => ({ prepare: noting('prepare', succeed({ kind: 'decisions' })) }),
    generations: () => undefined,
    media: { hold: async () => succeed({}) },
    session: async () => 'ses_one',
    ...over,
  } as unknown as ModelsCallSource
}
const chat = { command: 'chat', params: { model: 'm-1', prompt: 'say hi' } } as const
const refusal = (failure: object) => ({ failure: { failure } })

describe('the request of a chat or a decide', () => {
  it('goes through the batch interface first when the call was settled so, a chat only', async () => {
    const course = '{"batchWaitMs":300000}'
    const batched = { kind: 'llm', batchFirst: { waitMs: '300000' } }
    expect(await requestOf(sourceOf({ course }), chat)).toEqual({ ok: batched })
    const ask = { state: 's', questions: { holds: { type: 'noul' } } } as const
    const decide = { command: 'decide', params: { model: 'm-1', ask } } as const
    const decisions = { definition: { kind: 'decisions' } }
    const resolve = async () =>
      succeed({ kind: 'resolved', profile: decisions, selectable: true, reasons: [] })
    const asked = await requestOf(
      sourceOf({ course, profiles: () => ({ resolve }) as never }),
      decide,
    )
    expect(asked).toEqual({ ok: { kind: 'decisions' } })
  })

  it('asks for no entry of an opening when it goes through the batch interface, and for one when it does not', async () => {
    const opening = { text: 'the script', again: true }
    const asking = { command: 'chat', params: { ...chat.params, opening } } as const
    const followed = async (course: string | undefined) => {
      const seen: Seen = { resolve: [], prepare: [] }
      await requestOf(sourceOf(course === undefined ? {} : { course }, seen), asking)
      const [{ assembled }] = seen.prepare as [
        { assembled: { followUp: string; messages: unknown[] } },
      ]
      return [assembled.followUp, assembled.messages.length]
    }
    expect(await followed(undefined)).toEqual(['opening', 2])
    expect(await followed('{"batchWaitMs":300000}')).toEqual(['none', 2])
  })

  it('is formed for this tool call: the evidence and the id of the message come from the call, the source is the one of Models', async () => {
    const seen: Seen = { resolve: [], prepare: [] }
    expect(await requestOf(sourceOf({}, seen), chat)).toEqual({ ok: { kind: 'llm' } })
    const evidence = {
      owner: OWNER,
      record: 'tcall_one',
      revision: '1',
      digest: sha256(`${OWNER}:tcall_one`),
    }
    expect(seen.resolve).toMatchObject([
      { principal: 'agent', tenant: TENANT, route: 'm-1', required: { source: evidence } },
    ])
    expect(seen.prepare).toMatchObject([
      {
        principal: 'agent',
        tenant: TENANT,
        required: { source: evidence },
        assembled: {
          messages: [{ id: `msg_models_${sha256('tcall_one/message').slice(0, 40)}` }],
          source: { owner: OWNER, name: 'call-request' },
        },
      },
    ])
    const decide = {
      command: 'decide',
      params: { model: 'd-1', ask: { state: 's', questions: { go: { type: 'noul' } } } },
    }
    expect(await requestOf(sourceOf(), decide as never)).toEqual({ ok: { kind: 'decisions' } })
  })

  it('carries the output schema a chat gives as the parameter the named call of Model makes of it, the same a loop node gets', async () => {
    const output = {
      type: 'object',
      properties: { city: { type: 'string' } },
      required: ['city'],
      additionalProperties: false,
    }
    const params = { ...chat.params, maxOutputTokens: 64, output }
    const seen: Seen = { resolve: [], prepare: [] }
    await requestOf(sourceOf({}, seen), { command: 'chat', params })
    const direct: Seen = { resolve: [], prepare: [] }
    const source = sourceOf({}, direct)
    const origin = {
      evidence: { owner: OWNER, record: 'x', revision: '1', digest: sha256('x') },
      message: `msg_models_${sha256('x').slice(0, 40)}`,
      source: { owner: OWNER, name: 'call-request', revision: '1', digest: sha256('y') },
    }
    await formNamedChat(
      source,
      { principal: 'agent', tenant: TENANT } as never,
      origin as never,
      params,
    )
    const parametersOf = (prepared: unknown[]) =>
      (prepared[0] as { assembled: { parameters: unknown } }).assembled.parameters
    const read = readOutputSchema(output)
    expect(parametersOf(seen.prepare)).toEqual([
      { kind: 'max-output-tokens', value: '64' },
      { kind: 'output-schema', value: 'ok' in read ? read.ok : null },
    ])
    expect(parametersOf(seen.prepare)).toEqual(parametersOf(direct.prepare))
    expect(
      await requestOf(sourceOf(), {
        command: 'chat',
        params: { ...params, output: { type: 'string' } },
      }),
    ).toEqual(refusal({ kind: 'unsupported', reason: 'the output schema is not of type object.' }))
  })

  it('takes a reasoning effort of the five for a chat, and nothing else for one', () => {
    const parse = (reasoningEffort: string) => {
      const text = JSON.stringify({ ...chat.params, reasoningEffort })
      return modelsParameterCodec('chat').parse({ original: text, effective: text, complete: true })
    }
    for (const effort of REASONING_EFFORTS)
      expect(parse(effort)).toMatchObject({ ok: { params: { reasoningEffort: effort } } })
    expect(parse('ultra')).toHaveProperty('failure')
  })

  it('answers unavailable and says to try again later when Model cannot be reached now', async () => {
    const reason = 'the models cannot be reached now. Try again later.'
    expect(await requestOf(sourceOf({ profiles: () => undefined }), chat)).toEqual(
      refusal({ kind: 'unavailable', operation: 'models', reason }),
    )
  })

  it('says where to look next when no chat model has the name, and how to ask when the ask is no decision', async () => {
    const none = { resolve: async () => succeed({ kind: 'unknown' }) }
    expect(await requestOf(sourceOf({ profiles: () => none as never }), chat)).toEqual(
      refusal({
        kind: 'unsupported',
        reason: 'no chat model is named m-1. Use search to list the models.',
      }),
    )
    const decide = { command: 'decide', params: { model: 'd-1', ask: 'what?' } }
    expect(await requestOf(sourceOf(), decide as never)).toEqual(
      refusal({
        kind: 'unsupported',
        reason: 'ask is not a decision: it takes state and questions; see help decide.',
      }),
    )
  })

  it('gives every other refusal the sentence of Model as it is', async () => {
    const off = succeed({ kind: 'resolved', profile, selectable: false, reasons: ['no key'] })
    const profiles = () => ({ resolve: async () => off }) as never
    expect(await requestOf(sourceOf({ profiles }), chat)).toEqual(
      refusal({ kind: 'unsupported', reason: 'm-1 cannot be used now: no key.' }),
    )
  })
})
