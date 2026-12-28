import { accountCodec, organizationCodec, tenant as tenantOf } from '@omne-harness/legal-identity'
import { createModelProfiles, NO_RESEND_RETRY_POLICY, type SupplierPort } from '@omne-harness/model'
import {
  formNamedLive,
  type LiveAsk,
  type ModelFailure,
  type NamedCallOrigin,
} from '@omne-harness/model-contract'
import { judgeFixedModelRequest, type TokenizerSource } from '@omne-harness/model-contract/provider'
import { createCharacterTokenizers } from '@omne-harness/model-contract/testing'
import { describe, expect, it } from 'vitest'
import { createLivePreparation } from '../src/live-preparation.ts'
import { createOfficialProfileSource, officialProfileAdoption } from '../src/profile-source.ts'
import {
  LAB_DECISIONS,
  LAB_LIVE,
  LAB_LIVE_OWNER,
  LAB_OPENAI,
  labDefinitions,
} from './support/lab.ts'

const organization = organizationCodec.parse('org_00000000000000000000000001')
const account = accountCodec.parse('acc_00000000000000000000000001')
if (!organization.ok || !account.ok) throw new Error('no tenant for the tests')
const tenant = tenantOf(organization.value, account.value)
const MODEL = LAB_LIVE.name
const adoption = (name: string, digit: string) => ({
  owner: 'tests',
  name,
  revision: '1',
  digest: digit.repeat(64),
})
const SOURCE = adoption('live-probe', '2')
const DEFINITIONS = labDefinitions({
  retryPolicy: adoption('retry', '3'),
  compactionTriggerPercent: '80',
})
const DEFINITION = DEFINITIONS.find(definition => definition.kind === 'live')
if (DEFINITION === undefined) throw new Error('no official profile of the live model')
const official = createOfficialProfileSource<string>({
  definitions: DEFINITIONS,
  updatedAt: '2026-11-27T00:00:00Z',
})

type Asked = Parameters<SupplierPort<string>>[0]
// The official definitions with a live profile that only hears, or only speaks.
const liveTaking = (input: ['text'] | ['voice', 'text'], output: ['text'] | ['voice', 'text']) =>
  createOfficialProfileSource<string>({
    definitions: DEFINITIONS.map(definition =>
      definition.kind === 'live' ? { ...definition, input, output } : definition,
    ),
    updatedAt: '2026-11-27T00:00:00Z',
  })
const HEARS_ONLY = liveTaking(['voice', 'text'], ['text'])
const goingOnly = (media: readonly ['link'] | readonly ['direct']) =>
  createOfficialProfileSource<string>({
    definitions: DEFINITIONS.map(definition =>
      definition.kind === 'live' ? { ...definition, media } : definition,
    ),
    updatedAt: '2026-11-27T00:00:00Z',
  })
const SPEAKS_ONLY = liveTaking(['text'], ['voice', 'text'])
const ANSWERING = createOfficialProfileSource<string>({
  definitions: DEFINITIONS.map(definition =>
    definition.kind === 'live' ? { ...definition, asks: true as const } : definition,
  ),
  updatedAt: '2026-11-27T00:00:00Z',
})
const ASKS: readonly LiveAsk[] = [
  {
    name: 'end_call',
    about: 'caller',
    instructions: 'True when: the caller ends the call.',
    from: 0.9,
  },
  {
    name: 'farewell',
    about: 'model',
    instructions: 'True when: the model says goodbye.',
    from: 0.9,
  },
]

type Scene = Readonly<{
  off?: readonly string[]
  locked?: readonly string[]
  profilesFailure?: ModelFailure
  supplierFailure?: ModelFailure
  source?: typeof official
  tokenizers?: TokenizerSource
}>
function scene({
  off = [],
  locked = [],
  profilesFailure,
  supplierFailure,
  source = official,
  tokenizers = createCharacterTokenizers(),
}: Scene = {}) {
  const asked: Asked[] = []
  const profiles = createModelProfiles<string>({
    async read(access) {
      if (profilesFailure !== undefined) return { failure: profilesFailure }
      const read = await source.read(access)
      if (!('ok' in read)) return read
      const candidates = read.ok.candidates.map(candidate => ({
        ...candidate,
        excluded: off.includes(candidate.profile.identity.route),
        locked: locked.includes(candidate.profile.identity.route),
      }))
      return { ok: { ...read.ok, candidates } }
    },
  })
  const preparation = createLivePreparation<string>({
    profiles,
    tokenizers,
    supplierOf(input) {
      asked.push(input)
      if (supplierFailure !== undefined) return { failure: supplierFailure }
      const { adoption: chosen, provider, model } = input.supplier
      return { ok: { adoption: chosen, provider, model, credential: { layer: 'tenant' } } }
    },
  })
  const prepare = (
    more: Readonly<{
      model?: string
      voice?: string
      history?: readonly never[]
      handshake?: string
      asks?: readonly LiveAsk[]
      shorterHistories?: readonly number[]
    }> = {},
  ) =>
    preparation.prepare({
      principal: 'alice',
      tenant,
      model: more.model ?? MODEL,
      instructions: 'Answer the caller briefly.',
      ...(more.voice === undefined ? {} : { voice: more.voice }),
      ...(more.history === undefined ? {} : { history: more.history }),
      ...(more.handshake === undefined ? {} : { handshake: more.handshake }),
      ...(more.asks === undefined ? {} : { asks: more.asks }),
      ...(more.shorterHistories === undefined ? {} : { shorterHistories: more.shorterHistories }),
      source: SOURCE,
    })
  return { asked, prepare, preparation }
}

describe('the fixed request of a live call', () => {
  it('is a session on the live profile of the model, taking in what the profile takes in, sent once', async () => {
    const { prepare, asked } = scene()
    const prepared = await prepare()
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    const request = prepared.ok
    expect(judgeFixedModelRequest(request)).toEqual({ ok: request })
    const [supplier] = request.suppliers
    expect(supplier).toMatchObject({
      adoption: { owner: LAB_LIVE_OWNER, name: MODEL, revision: '1' },
      provider: 'openai',
      model: MODEL,
    })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.profile.identity).toEqual({
      scope: { kind: 'factory' },
      kind: 'live',
      route: MODEL,
    })
    expect(request).toEqual({
      kind: 'live',
      profile: officialProfileAdoption(DEFINITION),
      suppliers: [supplier],
      fallback: false,
      retryPolicy: NO_RESEND_RETRY_POLICY,
      source: SOURCE,
      input: DEFINITION.input,
      instructions: 'Answer the caller briefly.',
      history: [],
      voice: null,
      media: { via: 'link', audio: 'pcm16' },
    })
  })

  it('goes direct by the handshake reference given, when the profile has evidence for that way (C301)', async () => {
    const prepared = await scene().prepare({ handshake: 'hs-1' })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    expect(judgeFixedModelRequest(prepared.ok)).toEqual({ ok: prepared.ok })
    expect(prepared.ok.media).toEqual({ via: 'direct', handshake: 'hs-1' })
  })

  it.each([
    ['direct', goingOnly(['link']), 'hs-1'],
    ['link', goingOnly(['direct']), undefined],
  ] as const)(
    'forms no request %s when the profile has no evidence for that way, before any credential is read (C301)',
    async (via, source, handshake) => {
      const { prepare, asked } = scene({ source })
      expect(await prepare(handshake === undefined ? {} : { handshake })).toEqual({
        failure: { kind: 'invalid', field: 'media', reason: `no-evidence-for-${via}` },
      })
      expect(asked).toEqual([])
    },
  )

  it('carries the questions as given when the profile answers questions; not counted in any limit (C503)', async () => {
    const long = ASKS.map(ask => ({ ...ask, instructions: 'x'.repeat(200_000) }))
    for (const asks of [ASKS, long]) {
      const prepared = await scene({ source: ANSWERING }).prepare({ asks })
      if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
      expect(prepared.ok.asks).toEqual(asks)
      expect(judgeFixedModelRequest(prepared.ok)).toEqual({ ok: prepared.ok })
    }
    const none = await scene({ source: ANSWERING }).prepare({ asks: [] })
    expect(none).toEqual(await scene({ source: ANSWERING }).prepare())
    expect('ok' in none && 'asks' in none.ok).toBe(false)
  })

  it('forms no request that asks a question of a profile that answers none, before any credential is read (C503)', async () => {
    const { prepare, asked } = scene()
    expect(await prepare({ asks: ASKS })).toEqual({
      failure: { kind: 'invalid', field: 'asks', reason: 'not-answered' },
    })
    expect(asked).toEqual([])
    expect(await scene().prepare({ asks: [] })).toMatchObject({ ok: { kind: 'live' } })
  })

  it('keeps a voice the profile offers, and refuses another before any credential is read', async () => {
    const offered = await scene().prepare({ voice: 'marin' })
    expect(offered).toMatchObject({ ok: { voice: 'marin' } })
    const { prepare, asked } = scene()
    expect(await prepare({ voice: 'alloy' })).toEqual({
      failure: { kind: 'invalid', field: 'voice', reason: 'not-offered' },
    })
    expect(asked).toEqual([])
  })

  it.each([
    ['turned off', { off: [MODEL] }, 'excluded'],
    ['locked', { locked: [MODEL] }, 'locked'],
  ] as const)(
    'answers a model %s as such, before any credential is read',
    async (_case, setup, reason) => {
      const { prepare, asked } = scene(setup)
      expect(await prepare()).toEqual({ failure: { kind: 'invalid', field: 'model', reason } })
      expect(asked).toEqual([])
    },
  )

  it.each([LAB_OPENAI.name, LAB_DECISIONS.name])(
    'is refused for %s, which is no live model, before any credential is read',
    async model => {
      const { prepare, asked } = scene()
      expect(await prepare({ model })).toEqual({
        failure: { kind: 'invalid', field: 'model', reason: 'not-a-live-model' },
      })
      expect(asked).toEqual([])
    },
  )

  it('carries the failure of the profiles as it was answered', async () => {
    const profilesFailure = {
      kind: 'unavailable',
      dependency: 'model-profiles',
      diagnostic: 'away',
    } as const
    const { prepare, asked } = scene({ profilesFailure })
    expect(await prepare()).toEqual({ failure: profilesFailure })
    expect(asked).toEqual([])
  })

  it.each([
    ['only hears', HEARS_ONLY],
    ['only speaks', SPEAKS_ONLY],
  ])('refuses a live profile that %s, before any credential is read', async (_case, source) => {
    const { prepare, asked } = scene({ source })
    expect(await prepare()).toEqual({
      failure: { kind: 'invalid', field: 'model', reason: 'modality' },
    })
    expect(asked).toEqual([])
  })

  it('carries the failure of the supplier as it was answered', async () => {
    const supplierFailure = { kind: 'invalid', field: 'credential', reason: 'missing' } as const
    const { prepare, asked } = scene({ supplierFailure })
    expect(await prepare()).toEqual({ failure: supplierFailure })
    expect(asked).toHaveLength(1)
  })

  it('answers a history the request does not take as invalid, naming the field', async () => {
    const { prepare } = scene()
    expect(await prepare({ history: [{ role: 'nobody' }] as never })).toEqual({
      failure: { kind: 'invalid', field: '/history/0', reason: 'message' },
    })
  })
})

describe('the limits of the live profile on the fixed request', () => {
  const origin: NamedCallOrigin = {
    evidence: { owner: 'tests', record: 'call-1', revision: '1', digest: '4'.repeat(64) },
    message: `msg_${'a'.repeat(22)}`,
    source: SOURCE,
  }
  const access = { principal: 'alice', tenant }
  const limits = DEFINITION.kind === 'live' ? DEFINITION.limits : undefined
  // Through the named call, which makes the history the preparation is given.
  async function form(instructions: string, history: readonly { role: string; text: string }[]) {
    const { preparation } = scene()
    const lives = () => preparation
    return formNamedLive({ lives }, access, origin, { model: MODEL, instructions, history })
  }
  const turns = (count: number, text = 'hi') =>
    Array.from({ length: count }, (_, at) => ({ role: at % 2 === 0 ? 'user' : 'assistant', text }))
  const refusal = (text: string) => ({
    failure: expect.objectContaining({ kind: 'refused', code: 'prepare', text }) as unknown,
  })
  // The tokenizer of these tests counts a character as a token; a message costs 4 more.
  const sized = (tokens: number) => 'a'.repeat(tokens)

  it('reads the four limits of the profile', () => {
    expect(limits).toEqual({
      instructionsTokens: '16384',
      historyMessages: '128',
      historyTokens: '8192',
      commandTokens: '500',
    })
  })

  it('forms a request at each limit', async () => {
    const most = await form(sized(16384), turns(128, sized(60)))
    if (!('ok' in most)) throw new Error(JSON.stringify(most))
    expect(most.ok.history).toHaveLength(128)
    expect(most.ok.instructions).toBe(sized(16384))
  })

  it.each([
    [
      'a history of 129 messages',
      () => form('be brief', turns(129)),
      'the request to lab/live is not valid at history: 129 messages, at most 128.',
    ],
    [
      'a history of 8193 tokens, what each message costs with them',
      () => form('be brief', [...turns(127, sized(60)), { role: 'user', text: sized(61) }]),
      'the request to lab/live is not valid at history: 8193 tokens, at most 8192.',
    ],
    [
      'instructions of 16385 tokens',
      () => form(sized(16385), []),
      'the request to lab/live is not valid at instructions: 16385 tokens, at most 16384.',
    ],
  ] as const)('refuses %s, naming the limit, given and most', async (_case, run, text) => {
    expect(await run()).toEqual(refusal(text))
  })

  it.each([
    [[], undefined],
    [
      [1, 0],
      [1, 0],
    ],
  ])('fixes the shorter histories %o with the request', async (shorterHistories, kept) => {
    const { preparation } = scene()
    const base = await form('be brief', turns(3))
    if (!('ok' in base)) throw new Error(JSON.stringify(base))
    const { history } = base.ok
    const made = await preparation.prepare({
      ...access,
      model: MODEL,
      instructions: 'be brief',
      history,
      shorterHistories,
      source: SOURCE,
    })
    if (!('ok' in made)) throw new Error(JSON.stringify(made))
    expect(made.ok.shorterHistories).toEqual(kept)
  })

  it.each([[[0]], [[-1]], [[1.5]]])('refuses %o as the shorter histories of none', async given => {
    const { prepare } = scene()
    expect(await prepare({ shorterHistories: given })).toMatchObject({
      failure: { kind: 'invalid' },
    })
  })

  it('refuses shorter histories that do not get shorter', async () => {
    const { preparation } = scene()
    const base = await form('be brief', turns(3))
    if (!('ok' in base)) throw new Error(JSON.stringify(base))
    for (const shorterHistories of [[3], [2, 2], [1, 2]])
      expect(
        await preparation.prepare({
          ...base.ok,
          ...access,
          model: MODEL,
          shorterHistories,
        } as never),
      ).toMatchObject({ failure: { kind: 'invalid' } })
  })

  it('measures texts as the request is counted, and gives every tokenizer it was lent back', async () => {
    const tokenizers = createCharacterTokenizers()
    const { preparation } = scene({ tokenizers })
    const texts = ['', 'abc', '你好']
    expect(await preparation.measure({ ...access, model: MODEL, texts })).toEqual({
      ok: { tokens: [0, 3, 2], perMessage: 4 },
    })
    expect(tokenizers.lent()).toBe(0)
  })

  it('answers unavailable while nothing can be counted, and never goes by an estimate', async () => {
    const away = { kind: 'unavailable', diagnostic: 'closed' } as const
    const { preparation, prepare } = scene({ tokenizers: { acquire: () => ({ failure: away }) } })
    const failure = { kind: 'unavailable', dependency: 'tokenizer', diagnostic: 'closed' }
    expect(await prepare()).toEqual({ failure })
    expect(await preparation.measure({ ...access, model: MODEL, texts: ['a'] })).toEqual({
      failure,
    })
  })

  it('sends no unpaired surrogate: the upstream would read no JSON at all', async () => {
    const made = await form('be \ud83d brief', [{ role: 'user', text: 'cut \ude00 here' }])
    if (!('ok' in made)) throw new Error(JSON.stringify(made))
    expect(made.ok.instructions).toBe('be \ufffd brief')
    expect(JSON.stringify(made.ok.history)).toContain('cut \ufffd here')
  })
})
