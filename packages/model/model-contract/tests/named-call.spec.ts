import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  chatNeedOf,
  formNamedChat,
  formNamedDecision,
  formNamedGeneration,
  formNamedLive,
  namedCallEnd,
  namedCallProducts,
  namedCallReply,
  readOutputSchema,
  type Access,
  type NamedCallOrigin,
  type NamedCallPorts,
} from '@omne-harness/model-contract'

type Ports = NamedCallPorts<string>
type Input = Readonly<Record<string, unknown>>
const access = { principal: 'someone', tenant: 'a-tenant' } as unknown as Access<string>
const MESSAGE = `msg_models_${'a'.repeat(40)}`
const origin = {
  evidence: { owner: 'caller', record: 'call-1', revision: '1', digest: 'd'.repeat(64) },
  message: MESSAGE,
  source: { owner: 'caller', name: 'call-request', revision: '1', digest: 'e'.repeat(64) },
} as unknown as NamedCallOrigin
const profile = { definition: { kind: 'llm', input: ['text', 'image'], representation: 'rep-1' } }
const resolved = { kind: 'resolved', profile, selectable: true, reasons: [] }
const REQUEST = { kind: 'llm', marker: 'the fixed request' }
const reference = (mediaType: string) => ({
  storage: 'store',
  key: `key-${mediaType}`,
  mediaType,
  bytes: '12',
  digest: `sha256:${'a'.repeat(64)}`,
})

function ports(over: Partial<Record<keyof Ports, unknown>> = {}) {
  const seen: { resolve: Input[]; prepare: Input[] } = { resolve: [], prepare: [] }
  const answering = (key: keyof typeof seen, answer: unknown) => (input: Input) => {
    seen[key].push(input)
    return Promise.resolve(answer)
  }
  const made = {
    profiles: () => ({ resolve: answering('resolve', succeed(resolved)) }),
    requests: () => ({ prepare: answering('prepare', succeed(REQUEST)) }),
    decisions: () => ({ prepare: answering('prepare', succeed(REQUEST)) }),
    generations: () => ({ prepare: answering('prepare', succeed(REQUEST)) }),
    lives: () => ({ prepare: answering('prepare', succeed(REQUEST)) }),
    ...over,
  }
  return { seen, ports: made as unknown as Ports }
}
type Place = readonly [at: string, given: string | null, takes: string]
const refusal = (kind: string, code: string, text: string, ...places: readonly Place[]) =>
  fail({
    kind,
    code,
    text,
    ...(places.length === 0
      ? {}
      : { problems: places.map(([at, given, takes]) => ({ at, given, takes })) }),
  })
const LEAVE_OUT = 'm-1 does not take it: leave it out, or use another model'
const resolving = (answer: unknown) => ({ profiles: () => ({ resolve: async () => answer }) })
const preparing = (key: 'requests' | 'decisions' | 'generations' | 'lives', answer: unknown) => ({
  [key]: () => ({ prepare: async () => answer }),
})

describe('the request of a chat with a named model', () => {
  it('is the one message of the prompt, prepared with the profile the name resolves to', async () => {
    const { seen, ports: given } = ports()
    const formed = await formNamedChat(given, access, origin, { model: 'm-1', prompt: 'say hi' })
    expect(formed).toEqual(succeed(REQUEST))
    expect(seen.resolve).toEqual([
      {
        ...access,
        route: 'm-1',
        required: chatNeedOf({ modalities: ['text'], source: origin.evidence }),
      },
    ])
    expect(seen.prepare).toMatchObject([
      {
        ...access,
        profile,
        required: { modalities: ['text', 'image'], source: origin.evidence },
        assembled: {
          system: [],
          messages: [
            {
              id: MESSAGE,
              role: 'user',
              blocks: [
                {
                  id: 'models-prompt',
                  kind: 'text',
                  text: 'say hi',
                  visibility: { toHuman: true, toModel: true },
                },
              ],
            },
          ],
          tools: [],
          toolChoice: 'none',
          parameters: [],
          representation: 'rep-1',
          source: origin.source,
        },
      },
    ])
  })

  it('carries the system text, each named medium as a block of its modality, and the output limit', async () => {
    const { seen, ports: given } = ports()
    const media = [reference('image/png'), reference('audio/wav'), reference('application/pdf')]
    await formNamedChat(given, access, origin, {
      model: 'm-1',
      prompt: 'look',
      system: 'be brief',
      media,
      maxOutputTokens: 64,
    })
    const [{ assembled }] = seen.prepare as unknown as [{ assembled: Record<string, never[]> }]
    expect(assembled['system']).toMatchObject([{ id: 'models-system', text: 'be brief' }])
    expect(assembled['messages']![0]).toMatchObject({
      blocks: [
        { id: 'models-prompt' },
        { id: 'models-medium-0', kind: 'image', ref: media[0] },
        { id: 'models-medium-1', kind: 'voice', ref: media[1] },
        { id: 'models-medium-2', kind: 'file', ref: media[2] },
      ],
    })
    expect(assembled['parameters']).toEqual([{ kind: 'max-output-tokens', value: '64' }])
  })

  it('sends what several calls share as a message before its own, and says when more of them come', async () => {
    const { seen, ports: given } = ports()
    const assembled = async (chat: object) => {
      const formed = await formNamedChat(given, access, origin, {
        model: 'm-1',
        prompt: 'shot 3?',
        media: [reference('image/png')],
        ...chat,
      })
      return 'failure' in formed ? formed : (seen.prepare.at(-1)?.['assembled'] as Input)
    }
    const text = (id: string, said: string) => ({ id, kind: 'text', text: said })
    const own = {
      id: MESSAGE,
      role: 'user',
      blocks: [text('models-prompt', 'shot 3?'), { id: 'models-medium-0', kind: 'image' }],
    }
    const opening = { text: 'the script', media: [reference('image/png')] }
    const shared = {
      id: `${MESSAGE}-o`,
      role: 'user',
      blocks: [text('models-prompt', 'the script'), { id: 'models-medium-0', kind: 'image' }],
    }
    const alone = await assembled({})
    expect(alone).toMatchObject({ followUp: 'none', messages: [own] })
    expect(alone).toEqual(await assembled({ opening: undefined }))
    expect(await assembled({ opening })).toMatchObject({
      followUp: 'none',
      messages: [shared, own],
    })
    expect(await assembled({ opening: { ...opening, again: true } })).toMatchObject({
      followUp: 'opening',
      messages: [shared, own],
    })
    expect(await assembled({ system: 'be brief', opening: { again: true } })).toMatchObject({
      followUp: 'opening',
      messages: [own],
    })
    const before = seen.prepare.length
    expect(await assembled({ opening: { again: true } })).toEqual(
      refusal(
        'refused',
        'invalid-content',
        'the prompt, the opening or a named medium is not valid; an opening has text or media, or a system beside it.',
        ['opening', null, 'it takes text or media, or a system beside it'],
      ),
    )
    expect(seen.prepare).toHaveLength(before)
  })

  const reasoning = (efforts: readonly string[], over: Input = {}) => {
    const definition = { ...profile.definition, reasoningEfforts: efforts }
    const { seen, ports: given } = ports()
    const answer = succeed({ ...resolved, profile: { definition }, ...over })
    const sent = async (chosen?: 'low' | 'max') => {
      const formed = await formNamedChat(
        { ...given, ...resolving(answer) } as never,
        access,
        origin,
        {
          model: 'm-1',
          prompt: 'say hi',
          ...(chosen === undefined ? {} : { reasoningEffort: chosen }),
        } as never,
      )
      return 'failure' in formed ? formed : (seen.prepare.at(-1)?.['assembled'] as Input)
    }
    return { seen, sent }
  }

  it('carries the reasoning effort the caller chose, over the default the tenant set for the model', async () => {
    const { sent } = reasoning(['low', 'high'], { defaultReasoningEffort: 'high' })
    expect(await sent('low')).toMatchObject({
      parameters: [{ kind: 'reasoning-effort', value: 'low', scale: 'unified' }],
    })
    expect(await sent()).toMatchObject({
      parameters: [
        { kind: 'reasoning-effort', value: 'high', scale: 'unified', basis: 'preference' },
      ],
    })
    expect(await reasoning(['low', 'high']).sent()).toMatchObject({ parameters: [] })
  })

  it.each([
    [
      ['low', 'medium', 'high'],
      'm-1 takes the reasoning efforts low, medium, high, not max.',
      'm-1 takes one of low, medium, high',
    ],
    [[], 'm-1 takes no reasoning effort: leave it out.', 'm-1 takes none: leave it out'],
  ])(
    'is refused with the efforts the model has when it lacks the one chosen: %j',
    async (has, text, takes) => {
      const { seen, sent } = reasoning(has, { defaultReasoningEffort: 'high' })
      expect(await sent('max')).toEqual(
        refusal('refused', 'no-such-effort', text, ['reasoningEffort', 'max', takes]),
      )
      expect(seen.prepare).toEqual([])
    },
  )

  const SCHEMA = {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
    additionalProperties: false,
  }
  it('carries the output schema the caller wrote as a parameter of the request, beside the output limit', async () => {
    const { seen, ports: given } = ports()
    await formNamedChat(given, access, origin, {
      model: 'm-1',
      prompt: 'where',
      maxOutputTokens: 64,
      output: SCHEMA,
    })
    const [{ assembled }] = seen.prepare as unknown as [{ assembled: Record<string, never[]> }]
    const read = readOutputSchema(SCHEMA)
    expect(assembled['parameters']).toEqual([
      { kind: 'max-output-tokens', value: '64' },
      { kind: 'output-schema', value: 'ok' in read ? read.ok : null },
    ])
    expect(assembled['tools']).toEqual([])
  })

  it('is refused when the output schema is none the models take, saying where, and nothing is prepared', async () => {
    const { seen, ports: given } = ports()
    const output = { ...SCHEMA, additionalProperties: true }
    expect(
      await formNamedChat(given, access, origin, { model: 'm-1', prompt: 'where', output }),
    ).toEqual(
      refusal('refused', 'invalid-output', 'the output schema/additionalProperties is not false.', [
        'output',
        null,
        'the output schema/additionalProperties is not false',
      ]),
    )
    expect(seen.prepare).toEqual([])
  })

  it('says a model that takes no output schema does not, in words a caller can read', async () => {
    const failure = { kind: 'unsupported', field: 'output-schema' }
    const { ports: given } = ports(preparing('requests', fail(failure)))
    expect(
      await formNamedChat(given, access, origin, { model: 'm-1', prompt: 'where', output: SCHEMA }),
    ).toEqual(
      refusal('refused', 'prepare', 'm-1 does not take an output schema.', [
        'output',
        null,
        LEAVE_OUT,
      ]),
    )
  })

  const ask = { model: 'm-1', prompt: 'say hi' }
  it.each([
    [
      'the profiles cannot be reached',
      { profiles: () => undefined },
      refusal('unavailable', 'unreachable', 'the models cannot be reached now.'),
    ],
    [
      'the preparation cannot be reached',
      { requests: () => undefined },
      refusal('unavailable', 'unreachable', 'the models cannot be reached now.'),
    ],
    [
      'the name cannot be resolved now',
      resolving(fail({ kind: 'unavailable', diagnostic: 'down' })),
      refusal('unavailable', 'unreadable', 'the model m-1 cannot be read now.'),
    ],
    [
      'no model has the name',
      resolving(succeed({ kind: 'unknown' })),
      refusal('refused', 'no-such-model', 'no chat model is named m-1.'),
    ],
    [
      'the model was withdrawn',
      resolving(succeed({ kind: 'absent', reason: 'withdrawn' })),
      refusal('refused', 'no-such-model', 'm-1 was withdrawn.'),
    ],
    [
      'the tenant turned the model off',
      resolving(succeed({ kind: 'absent', reason: 'excluded' })),
      refusal('refused', 'not-selectable', 'm-1 is turned off for this tenant.'),
    ],
    [
      'the name is of another kind of model',
      resolving(succeed({ ...resolved, profile: { definition: { kind: 'decisions' } } })),
      refusal('refused', 'no-such-model', 'no chat model is named m-1.'),
    ],
    [
      'the model cannot be selected now',
      resolving(succeed({ ...resolved, selectable: false, reasons: ['no key', 'disabled'] })),
      refusal('refused', 'not-selectable', 'm-1 cannot be used now: no key, disabled.'),
    ],
    [
      'the preparation is unavailable',
      preparing('requests', fail({ kind: 'unavailable', diagnostic: 'down' })),
      refusal('unavailable', 'unformed', 'the request to m-1 cannot be formed now.'),
    ],
    [
      'the model does not take a field',
      preparing('requests', fail({ kind: 'unsupported', field: 'image', adapter: 'a' })),
      refusal('refused', 'prepare', 'm-1 does not take image.', ['image', null, LEAVE_OUT]),
    ],
    [
      'the request is not valid',
      preparing('requests', fail({ kind: 'invalid', field: 'messages', reason: 'empty' })),
      refusal('refused', 'prepare', 'the request to m-1 is not valid at messages: empty.', [
        'messages',
        null,
        'it is not valid: empty',
      ]),
    ],
    [
      'the preparation refuses otherwise',
      preparing('requests', fail({ kind: 'denied' })),
      refusal('refused', 'denied', 'the request to m-1 was refused: denied.'),
    ],
  ])('is refused when %s', async (_name, over, expected) => {
    expect(await formNamedChat(ports(over).ports, access, origin, ask)).toEqual(expected)
  })

  it('is refused when a named medium or the system text is no content block, and nothing is prepared', async () => {
    const { seen, ports: given } = ports()
    const bad = { ...reference('image/png'), bytes: 'many' }
    const good = reference('image/png')
    expect(await formNamedChat(given, access, origin, { ...ask, media: [good, bad] })).toEqual(
      refusal('refused', 'invalid-content', 'the prompt or a named medium is not valid.', [
        'media[1]',
        JSON.stringify(bad),
        'it takes a content reference: every field as the receipt that gave it has it',
      ]),
    )
    expect(
      await formNamedChat(given, access, origin, { ...ask, prompt: 7 as unknown as string }),
    ).toMatchObject({ failure: { problems: [{ at: 'prompt' }] } })
    expect(
      await formNamedChat(given, access, origin, { ...ask, system: 7 as unknown as string }),
    ).toEqual(
      refusal('refused', 'invalid-system', 'the system text is not valid.', [
        'system',
        null,
        'it takes text',
      ]),
    )
    expect(seen.prepare).toEqual([])
  })
})

describe('the request of a decision with a named model', () => {
  const asked = { state: 'the facts', questions: { go: { type: 'noul' } } }
  it('is prepared from the model name and the ask as they were given', async () => {
    const { seen, ports: given } = ports()
    const formed = await formNamedDecision(given, access, origin, { model: 'd-1', ask: asked })
    expect(formed).toEqual(succeed(REQUEST))
    expect(seen.prepare).toEqual([{ ...access, model: 'd-1', ask: asked, source: origin.source }])
  })

  it('is refused when the decision models cannot be reached, the ask is no decision, or the preparation refuses', async () => {
    const none = ports({ decisions: () => undefined }).ports
    expect(await formNamedDecision(none, access, origin, { model: 'd-1', ask: asked })).toEqual(
      fail({
        kind: 'unavailable',
        code: 'unreachable',
        text: 'the decision models cannot be reached now.',
      }),
    )
    const { seen, ports: given } = ports()
    expect(await formNamedDecision(given, access, origin, { model: 'd-1', ask: 'what?' })).toEqual(
      refusal('refused', 'not-a-decision', 'ask is not a decision: it takes state and questions.', [
        'ask',
        null,
        'it takes state, and questions by name',
      ]),
    )
    expect(seen.prepare).toEqual([])
    const refusing = ports(preparing('decisions', fail({ kind: 'denied' }))).ports
    expect(await formNamedDecision(refusing, access, origin, { model: 'd-1', ask: asked })).toEqual(
      refusal('refused', 'denied', 'the request to d-1 was refused: denied.'),
    )
    const other = fail({ kind: 'invalid', field: 'model', reason: 'not-a-decision-model' })
    expect(
      await formNamedDecision(ports(preparing('decisions', other)).ports, access, origin, {
        model: 'd-1',
        ask: asked,
      }),
    ).toEqual(
      refusal('refused', 'cannot-decide', 'd-1 cannot decide for you: not-a-decision-model.'),
    )
  })
})

describe('the request of a generation with a named model', () => {
  const asked = { model: 'g-1', parameters: { prompt: 'a cat' } }
  it('is prepared from the model name and the parameters as they were given', async () => {
    const { seen, ports: given } = ports()
    expect(await formNamedGeneration(given, access, origin, asked)).toEqual(succeed(REQUEST))
    expect(seen.prepare).toEqual([{ ...access, ...asked, source: origin.source }])
  })

  it('is refused when the generation models cannot be reached, the model cannot generate for the caller, or the preparation refuses', async () => {
    const none = ports({ generations: () => undefined }).ports
    expect(await formNamedGeneration(none, access, origin, asked)).toEqual(
      fail({
        kind: 'unavailable',
        code: 'unreachable',
        text: 'the generation models cannot be reached now.',
      }),
    )
    const cannot = fail({ kind: 'invalid', field: 'model', reason: 'it is off' })
    expect(
      await formNamedGeneration(
        ports(preparing('generations', cannot)).ports,
        access,
        origin,
        asked,
      ),
    ).toEqual(
      fail({
        kind: 'refused',
        code: 'cannot-generate',
        text: 'g-1 cannot generate for you: it is off.',
      }),
    )
    const untaken = fail({ kind: 'unsupported', field: 'model', adapter: 'a' })
    expect(
      await formNamedGeneration(
        ports(preparing('generations', untaken)).ports,
        access,
        origin,
        asked,
      ),
    ).toEqual(
      refusal('refused', 'prepare', 'g-1 does not take model.', [
        'model',
        null,
        'g-1 does not take it: leave it out, or use another model',
      ]),
    )
    const invalid = fail({ kind: 'invalid', field: 'parameters/size', reason: 'value' })
    expect(
      await formNamedGeneration(
        ports(preparing('generations', invalid)).ports,
        access,
        origin,
        asked,
      ),
    ).toEqual(
      refusal('refused', 'prepare', 'the request to g-1 is not valid at parameters/size: value.', [
        'parameters/size',
        null,
        'it is not valid: value',
      ]),
    )
    const problems = [
      {
        parameter: 'size',
        text: 'size was given 9; it takes S, M',
        given: '9',
        takes: 'it takes S, M',
      },
      { parameter: 'prompt', text: 'prompt is required', given: null, takes: 'it is required' },
    ]
    const wrong = { kind: 'invalid', field: 'parameters/size', reason: 'value', problems }
    const listed = fail(wrong)
    expect(
      await formNamedGeneration(
        ports(preparing('generations', listed)).ports,
        access,
        origin,
        asked,
      ),
    ).toEqual(
      refusal(
        'refused',
        'prepare',
        'nothing was sent and nothing was charged: g-1 does not take these parameters.\n- size was given 9; it takes S, M.\n- prompt is required.',
        ['parameters.size', '9', 'it takes S, M'],
        ['parameters.prompt', null, 'it is required'],
      ),
    )
    const shown = fail({ ...wrong, example: { prompt: 'rain', images: ['<image 1>'] } })
    expect(
      await formNamedGeneration(
        ports(preparing('generations', shown)).ports,
        access,
        origin,
        asked,
      ),
    ).toMatchObject({
      failure: {
        example: { prompt: 'rain', images: ['<image 1>'] },
        text: expect.stringMatching(
          /prompt is required\.\nan example it takes: \{"prompt":"rain","images":\["<image 1>"\]\}$/u,
        ) as string,
      },
    })
  })
})

describe('the request of a live call with a named model (C216)', () => {
  const shown = { toHuman: true, toModel: true }
  const asked = { model: 'v-1', instructions: 'be brief' }
  it('is prepared from the model name and the instructions, with the voice and the turns before it when given', async () => {
    const { seen, ports: given } = ports()
    expect(await formNamedLive(given, access, origin, asked)).toEqual(succeed(REQUEST))
    expect(seen.prepare).toStrictEqual([{ ...access, ...asked, source: origin.source }])
    const turns = [
      { role: 'developer', text: 'the caller is Priya' },
      { role: 'user', text: 'hi' },
      { role: 'assistant', text: 'hello' },
    ] as const
    const again = ports()
    const told = { ...asked, voice: 'alloy', history: turns }
    expect(await formNamedLive(again.ports, access, origin, told)).toEqual(succeed(REQUEST))
    const turn = (at: number, role: string, text: string) => ({
      id: `${MESSAGE}-h${at}`,
      role,
      blocks: [{ kind: 'text', id: `models-turn-${at}`, visibility: shown, text }],
    })
    expect(again.seen.prepare).toEqual([
      {
        ...access,
        ...asked,
        voice: 'alloy',
        history: [
          turn(0, 'system_reminder', 'the caller is Priya'),
          turn(1, 'user', 'hi'),
          turn(2, 'assistant', 'hello'),
        ],
        source: origin.source,
      },
    ])
  })

  it('takes as a turn only words of the developer, the user or the assistant, and names each turn a message id however long the message id it comes from', async () => {
    const refused = fail({
      kind: 'refused',
      code: 'invalid-content',
      text: 'turn 0 of the history is not the words of the developer, the user or the assistant.',
    })
    for (const odd of [null, 'hi', { role: 'system_reminder', text: 'x' }, { role: 'user' }]) {
      const { seen, ports: given } = ports()
      expect(await formNamedLive(given, access, origin, { ...asked, history: [odd] })).toEqual(
        refused,
      )
      expect(seen.prepare).toEqual([])
    }
    const longest = { ...origin, message: `msg_${'b'.repeat(64)}` } as unknown as NamedCallOrigin
    const { seen, ports: given } = ports()
    const told = { ...asked, history: [{ role: 'user', text: 'hi' }] }
    expect(await formNamedLive(given, access, longest, told)).toEqual(succeed(REQUEST))
    expect(seen.prepare[0]).toMatchObject({ history: [{ id: `msg_${'b'.repeat(61)}-h0` }] })
  })

  it('passes a handshake reference on as the way the voice goes; one that is no reference is refused unprepared (C301)', async () => {
    const { seen, ports: given } = ports()
    expect(await formNamedLive(given, access, origin, { ...asked, media: 'hs-1' })).toEqual(
      succeed(REQUEST),
    )
    expect(seen.prepare).toStrictEqual([
      { ...access, ...asked, handshake: 'hs-1', source: origin.source },
    ])
    for (const media of ['', 5, { handshake: 'hs-1' }]) {
      const odd = ports()
      expect(await formNamedLive(odd.ports, access, origin, { ...asked, media })).toEqual(
        fail({
          kind: 'refused',
          code: 'invalid-content',
          text: 'media is not a handshake reference.',
        }),
      )
      expect(odd.seen.prepare).toEqual([])
    }
  })

  it('passes the questions on as given, and says so when the model answers none (C503)', async () => {
    const asks = [{ name: 'end_call', about: 'caller', instructions: 'True when: bye.', from: 0.9 }]
    const { seen, ports: given } = ports()
    expect(await formNamedLive(given, access, origin, { ...asked, asks })).toEqual(succeed(REQUEST))
    expect(seen.prepare).toStrictEqual([{ ...access, ...asked, asks, source: origin.source }])
    const none = fail({ kind: 'invalid', field: 'asks', reason: 'not-answered' })
    expect(
      await formNamedLive(ports(preparing('lives', none)).ports, access, origin, {
        ...asked,
        asks,
      }),
    ).toEqual(
      fail({
        kind: 'refused',
        code: 'cannot-talk',
        text: 'v-1 answers no questions about what is said on a call: no measured evidence stands behind them.',
      }),
    )
    const odd = ports()
    expect(await formNamedLive(odd.ports, access, origin, { ...asked, asks: 'end_call' })).toEqual(
      fail({
        kind: 'refused',
        code: 'invalid-content',
        text: 'asks is not a list of questions: asks type.',
      }),
    )
    expect(odd.seen.prepare).toEqual([])
    const far = ports()
    const over = [{ ...asks[0], from: 1.5 }]
    expect(await formNamedLive(far.ports, access, origin, { ...asked, asks: over })).toEqual(
      fail({
        kind: 'refused',
        code: 'invalid-content',
        text: 'asks is not a list of questions: asks/0/from range.',
      }),
    )
    expect(far.seen.prepare).toEqual([])
  })

  it('says which way of the voice has no evidence behind it when the profile does not take it (C301)', async () => {
    const none = fail({ kind: 'invalid', field: 'media', reason: 'no-evidence-for-direct' })
    const given = ports(preparing('lives', none)).ports
    expect(await formNamedLive(given, access, origin, { ...asked, media: 'hs-1' })).toEqual(
      fail({
        kind: 'refused',
        code: 'cannot-talk',
        text: 'v-1 cannot take its voice straight from a device: no measured evidence stands behind that way.',
      }),
    )
    const link = fail({ kind: 'invalid', field: 'media', reason: 'no-evidence-for-link' })
    expect(
      await formNamedLive(ports(preparing('lives', link)).ports, access, origin, asked),
    ).toEqual(
      fail({
        kind: 'refused',
        code: 'cannot-talk',
        text: 'v-1 cannot take its voice over this link: no measured evidence stands behind that way.',
      }),
    )
  })

  it('is refused when the live models cannot be reached, a turn is no words of the developer, the user or the assistant, or the model cannot hold a live call', async () => {
    const none = ports({ lives: () => undefined }).ports
    expect(await formNamedLive(none, access, origin, asked)).toEqual(
      fail({
        kind: 'unavailable',
        code: 'unreachable',
        text: 'the live models cannot be reached now.',
      }),
    )
    const odd = { ...asked, history: [{ role: 'system', text: 'x' }] }
    const { seen, ports: given } = ports()
    expect(await formNamedLive(given, access, origin, odd)).toEqual(
      fail({
        kind: 'refused',
        code: 'invalid-content',
        text: 'turn 0 of the history is not the words of the developer, the user or the assistant.',
      }),
    )
    expect(seen.prepare).toEqual([])
    const silent = fail({ kind: 'invalid', field: 'model', reason: 'not-a-live-model' })
    expect(
      await formNamedLive(ports(preparing('lives', silent)).ports, access, origin, asked),
    ).toEqual(
      fail({
        kind: 'refused',
        code: 'cannot-talk',
        text: 'v-1 cannot hold a live call for you: not-a-live-model.',
      }),
    )
    const mute = fail({ kind: 'invalid', field: 'voice', reason: 'not-offered' })
    expect(
      await formNamedLive(ports(preparing('lives', mute)).ports, access, origin, asked),
    ).toEqual(
      refusal('refused', 'prepare', 'the request to v-1 is not valid at voice: not-offered.', [
        'voice',
        null,
        'it is not valid: not-offered',
      ]),
    )
  })
})

describe('how a named call ended and what it gave', () => {
  it('reads the end from the termination: failed with its fault, interrupted, or completed, at the output limit or not', () => {
    const fault = { cause: 'provider', diagnostic: 'overloaded' }
    expect(namedCallEnd({ kind: 'failed', fault } as never)).toEqual({ kind: 'failed', ...fault })
    expect(namedCallEnd({ kind: 'interrupted' } as never)).toEqual({ kind: 'interrupted' })
    expect(namedCallEnd({ kind: 'completed', reason: 'stop' } as never)).toEqual({
      kind: 'completed',
      limit: false,
    })
    expect(
      namedCallEnd({ kind: 'completed', reason: 'limit', truncation: 'output-budget' } as never),
    ).toEqual({
      kind: 'completed',
      limit: true,
    })
  })

  it('reads the reply of a chat as its text, sealed or still growing, one part a line; other parts are no text', () => {
    const text = (value: string) => ({
      kind: 'sealed',
      block: { kind: 'text', text: value },
      trims: [],
    })
    const parts = [
      text('first'),
      { kind: 'sealed', block: { kind: 'reasoning-state' }, trims: [] },
      { kind: 'partial', content: 'reasoning', value: 'thinking', trims: [] },
      { kind: 'partial', content: 'text', value: 'second', trims: [] },
    ]
    expect(namedCallReply(parts as never)).toBe('first\nsecond')
    expect(namedCallReply([])).toBe('')
  })

  it('reads the products of a generation in their order: a medium by its reference and facts, words as they are', () => {
    const ref = reference('image/png')
    const made = { kind: 'image', ref, facts: { width: 8 } }
    const parts = [
      { kind: 'sealed', block: made, trims: [] },
      { kind: 'sealed', block: { id: 'w', kind: 'text', text: 'said' }, trims: [] },
      { kind: 'partial', content: 'text', value: 'x', trims: [] },
    ]
    expect(namedCallProducts(parts as never)).toEqual([made, { kind: 'text', text: 'said' }])
  })
})
