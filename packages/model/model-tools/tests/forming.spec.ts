import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { formNamedChat, readOutputSchema, REASONING_EFFORTS } from '@omne-harness/model-contract'
import { requestOf } from '../src/forming.ts'
import { modelsParameterCodec, type ModelsCallSource } from '../src/index.ts'
import { createWorld, resolved, TENANT } from './world.ts'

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
    embeddings: () => undefined,
    reranks: () => undefined,
    media: { hold: async () => succeed({}) },
    session: async () => 'ses_one',
    ...over,
  } as unknown as ModelsCallSource
}
const chat = { command: 'chat', params: { model: 'm-1', prompt: 'say hi' } } as const
const toldOf = async (source: ModelsCallSource, args: Parameters<typeof requestOf>[1]) => {
  const formed = await requestOf(source, args)
  return 'failure' in formed
    ? callFailureText(`Models ${args.command}`, formed.failure)
    : 'it was formed'
}
const FREE = 'Nothing was sent and nothing is charged.'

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
      await toldOf(sourceOf(), {
        command: 'chat',
        params: { ...params, output: { type: 'string' } },
      }),
    ).toBe(
      `Models chat did not run: one thing to correct. output: the output schema is not of type object. ${FREE}`,
    )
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

  it('says it was free and may be sent again when Model cannot be reached now', async () => {
    expect(await toldOf(sourceOf({ profiles: () => undefined }), chat)).toBe(
      'Models chat did not run: the models cannot be reached now; nothing was sent and nothing is charged. Nothing was done; send the same call again in a minute.',
    )
  })

  it('names each medium that is no content reference, by its place', async () => {
    const good = { storage: 's', key: 'k', mediaType: 'image/png', bytes: '1', digest: 'd' }
    const params = { ...chat.params, media: [good, { ...good, bytes: 'many' }] }
    expect(await toldOf(sourceOf(), { command: 'chat', params })).toBe(
      `Models chat did not run: one thing to correct. media[1]: it takes a content reference: every field as the receipt that gave it has it; you gave ${JSON.stringify({ ...good, bytes: 'many' })}. ${FREE}`,
    )
  })

  it('says what a decision takes when the ask is none, and that a caller may not ask', async () => {
    const decide = { command: 'decide', params: { model: 'd-1', ask: 'what?' } } as never
    expect(await toldOf(sourceOf(), decide)).toBe(
      `Models decide did not run: one thing to correct. ask: it takes state, and questions by name. ${FREE}`,
    )
    const requests = () => ({ prepare: async () => fail({ kind: 'denied', action: 'x' }) }) as never
    expect(await toldOf(sourceOf({ requests }), chat)).toBe(
      'Models chat did not run: you may not ask m-1; nothing was sent and nothing is charged. Nothing in this call changes that: take another way, or tell the person.',
    )
    const conflict = () => ({ prepare: async () => fail({ kind: 'not-settled' }) }) as never
    expect(await toldOf(sourceOf({ requests: conflict }), chat)).toBe(
      'Models chat broke inside: the request to m-1 was refused: not-settled. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })
})

describe('a model a call names and cannot use', () => {
  const world = createWorld()
  world.state.profiles = [
    resolved('llm', 'openai/gpt-6', { selectable: false, reasons: ['not-enabled'] }),
    resolved('llm', 'openai/gpt-6-mini'),
    resolved('llm', 'a/locked', { selectable: false, reasons: ['locked', 'not-enabled'] }),
    resolved('llm', 'a/blind', { selectable: false, reasons: ['modality'] }),
    resolved('llm', 'a/other'),
    resolved('generation', 'a/draw'),
    resolved('live', 'a/talk'),
  ]
  const withdrawn = 'a/gone'
  const profiles = world.source().profiles()
  const source = {
    ...world.source(),
    profiles: () => ({
      ...profiles,
      resolve: async (input: { route: string }) =>
        succeed({
          kind: 'absent',
          reason:
            input.route === withdrawn
              ? 'withdrawn'
              : input.route === 'openai/gpt-6'
                ? 'excluded'
                : 'unknown-name',
        }),
    }),
    requests: () => ({ prepare: async () => succeed({}) }),
  } as unknown as ModelsCallSource
  const LIST = 'Models search with kind "llm" lists all'
  it.each([
    [
      'openai/gpt-6',
      `Models chat did not run: openai/gpt-6 is turned off for this tenant. A person turns it on in the model list: ask them, or use another: ${LIST}.`,
    ],
    [
      'a/locked',
      `Models chat did not run: the organization of this tenant locked a/locked. Only the organization can unlock it: use another: ${LIST}.`,
    ],
    [
      'a/blind',
      `Models chat did not run: a/blind is not for a call like this. Sending it again will not help. Instead: use another: ${LIST}.`,
    ],
    [
      'a/other',
      'Models chat did not run: a/other was changing in the model list. Nothing was done; send the same call again.',
    ],
    [
      'a/draw',
      `Models chat did not run: a/draw is a generation model, not a chat model. Sending it again will not help. Instead: Models generate asks it, or ${LIST}.`,
    ],
    [
      'a/talk',
      `Models chat did not run: a/talk is a live model, not a chat model. Sending it again will not help. Instead: only a live loop starts it, or ${LIST}.`,
    ],
    [
      withdrawn,
      `Models chat did not run: a/gone was withdrawn. Sending it again will not help. Instead: ${LIST}.`,
    ],
    [
      'openai/gpt6-mini',
      `Models chat did not run: one thing to correct. model: no model has this name; the nearest: openai/gpt-6-mini, openai/gpt-6; ${LIST}; you gave "openai/gpt6-mini".`,
    ],
    [
      'nothing/like-any',
      `Models chat did not run: one thing to correct. model: no model has this name; ${LIST}; you gave "nothing/like-any".`,
    ],
  ])('%s', async (model, told) => {
    expect(await toldOf(source, { command: 'chat', params: { model, prompt: 'x' } })).toBe(told)
  })

  it('says there is none of the kind where the tenant has none', async () => {
    const none = { ...createWorld().source(), requests: source.requests, profiles: () => profiles }
    world.state.profiles = []
    expect(await toldOf(none as never, chat)).toContain(
      'this tenant has no model of the kind; Models search lists all; you gave "m-1"',
    )
  })
})
