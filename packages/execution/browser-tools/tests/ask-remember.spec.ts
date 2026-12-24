import { describe, expect, it } from 'vitest'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { createSchemaProvider, validate } from '@omne-harness/schema-provider'
import { createIndependentToolScope } from '@omne-harness/tool'
import type { ToolDecision } from '@omne-harness/tool-contract'
import { segmentContextOf, type ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type { FillValue } from '@omne-harness/browser-contract'
import {
  askCommands,
  askExecutor,
  askToolModule,
  attachAskRemembering,
  type AskRememberingPort,
} from '@omne-harness/tool-definitions'
import { askStateSchema } from '@omne-harness/tool-definitions/authoring'
import { attachBrowserKeeping, type BrowserKeepingPort } from '../src/index.ts'

const SITE = 'https://shop.example.com'
const CARD_REF = 'secret-ref:browser:Y2FyZA'
const ACCOUNT_REF = 'secret-ref:browser:YWNjb3VudA'
const GIVEN = 'secret-ref:human-intervention:Z2l2ZW4'

type World = Readonly<{
  plain?: Readonly<Record<string, string>> | 'unavailable'
  secret?: Readonly<Record<string, string>> | 'unavailable'
  keep?: 'remembered' | 'not-remembered'
  remember?: 'remembered' | 'not-remembered'
  ports?: boolean
}>

function scope(): ToolExecutionScope {
  const made = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in made) throw new Error(JSON.stringify(made.failure))
  return made.ok
}

function world(given: World = {}) {
  const reads: string[] = []
  const kept: Readonly<Record<string, string>>[] = []
  const remembered: { origin: string; values: readonly { name: string; value: FillValue }[] }[] = []
  const answers: AskRememberingPort = {
    async answers() {
      reads.push('plain')
      return given.plain ?? {}
    },
    async keep(values) {
      kept.push(values)
      return given.keep ?? 'remembered'
    },
  }
  const keeping: BrowserKeepingPort = {
    async remembered(origin) {
      reads.push(origin)
      const secret = given.secret ?? {}
      return secret === 'unavailable'
        ? secret
        : Object.entries(secret).map(([name, reference]) => ({ name, reference }))
    },
    async remember(origin, values) {
      remembered.push({ origin, values })
      return given.remember ?? 'remembered'
    },
    personAnswers: async () => 'can-ask',
    identity: async () => 'session',
    returnAfterMs: async () => null,
  }
  const context = () =>
    segmentContextOf(
      (given.ports === false
        ? scope()
        : attachAskRemembering(attachBrowserKeeping(scope(), keeping), answers)
      ).context,
    )
  return { reads, kept, remembered, context }
}

function parse(args: unknown) {
  const entry = askCommands.find(item => item.name === 'form')
  if (entry === undefined) throw new Error('Missing command form')
  const text = JSON.stringify(args)
  return entry.codec.parse({ original: text, effective: text, complete: true })
}
async function initial(args: unknown, at: ReturnType<typeof world>) {
  const read = parse(args)
  if ('failure' in read) throw new Error(JSON.stringify(read.failure))
  const segment = await askExecutor.initial(read.ok, null, at.context())
  if ('failure' in segment) throw new Error(JSON.stringify(segment.failure))
  return segment.ok
}
async function suspended(args: unknown, at: ReturnType<typeof world>) {
  const segment = await initial(args, at)
  if (segment.kind !== 'suspended') throw new Error('Ask initial must suspend here.')
  const [card] = JSON.parse(writeJsonText(segment.wait.request)).questions
  return { card, state: segment.state }
}
async function resumed(
  checkpoint: Uint8Array,
  response: ToolDecision<unknown>,
  at: ReturnType<typeof world>,
) {
  const segment = await askExecutor.resume({ checkpoint, response }, null, at.context())
  if ('failure' in segment) throw new Error(JSON.stringify(segment.failure))
  if (segment.ok.kind !== 'completed') throw new Error('Ask resume must complete.')
  return segment.ok.value
}
const filled = (remember: boolean, ...items: readonly (readonly [string, object])[]) =>
  ({
    kind: 'answer',
    value: {
      answers: [
        {
          cardId: 'f1',
          kind: 'form',
          fields: items.map(([name, value]) => ({ name, value })),
          remember,
        },
      ],
    },
  }) as const

const address = {
  title: 'Shipping address',
  description: 'The order ships to it.',
  fields: [
    { name: 'who', label: 'Name' },
    { name: 'phone', label: 'Phone' },
    { name: 'city', label: 'City' },
  ],
  remember: true,
}
const names = (card: { fields: readonly { name: string }[] }) => card.fields.map(item => item.name)

describe('a form that offers to remember', () => {
  it('offers the tick on the card only when the arguments ask for it', async () => {
    const at = world()
    expect((await suspended(address, at)).card.remember).toBe(true)
    expect((await suspended({ ...address, remember: false }, at)).card.remember).toBe(false)
    const { remember: _, ...silent } = address
    expect((await suspended(silent, at)).card.remember).toBe(false)
  })

  it('leaves off the card the fields remembered before and writes them back in field order', async () => {
    const at = world({ plain: { who: 'Ada', city: 'Paris' } })
    const { card, state } = await suspended(address, at)
    expect(names(card)).toEqual(['phone'])
    expect(at.reads).toEqual(['plain'])
    const text = await resumed(state, filled(false, ['phone', { kind: 'text', text: '123' }]), at)
    expect(text).toBe(
      [
        'Form Shipping address:',
        'who (Name): "Ada" (remembered)',
        'phone (Phone): "123"',
        'city (City): "Paris" (remembered)',
      ].join('\n'),
    )
  })

  it('fills a secret field from what the browser remembered for the destination of the form', async () => {
    const at = world({ secret: { card: CARD_REF } })
    const pay = {
      title: 'Pay',
      description: 'D',
      fields: [
        { name: 'holder', label: 'Holder' },
        { name: 'card', label: 'Card number', secret: true },
      ],
      destination: SITE,
      remember: true,
    }
    const { card, state } = await suspended(pay, at)
    expect(at.reads).toContain(SITE)
    expect(names(card)).toEqual(['holder'])
    const text = await resumed(state, filled(false, ['holder', { kind: 'text', text: 'Ada' }]), at)
    expect(text.split('\n').slice(0, 3)).toEqual([
      'Form Pay:',
      'holder (Holder): "Ada"',
      `card (Card number): ${CARD_REF} (remembered)`,
    ])
    expect(text.split('\n').at(-1)).toMatch(/^A value that starts with "secret-ref:" is a token/u)
  })

  it('takes no answer to a field it did not ask because it was remembered', async () => {
    const at = world({ plain: { who: 'Ada', city: 'Paris' } })
    const { state } = await suspended(address, at)
    const answer = filled(
      false,
      ['who', { kind: 'text', text: 'Bob' }],
      ['phone', { kind: 'text', text: '1' }],
    )
    const segment = await askExecutor.resume(
      { checkpoint: state, response: answer },
      null,
      at.context(),
    )
    expect(segment).toMatchObject({
      failure: {
        what: 'the answer that came back does not fit what was asked, so it cannot be used',
      },
    })
  })

  it('fills a plain field the person once kept secret for the site with its reference', async () => {
    const at = world({ plain: { account: 'visible' }, secret: { account: ACCOUNT_REF } })
    const form = {
      title: 'Sign up',
      description: 'D',
      fields: [
        { name: 'account', label: 'Account' },
        { name: 'nick', label: 'Nick' },
      ],
      destination: SITE,
      remember: true,
    }
    const { card, state } = await suspended(form, at)
    expect(names(card)).toEqual(['nick'])
    const text = await resumed(state, filled(false, ['nick', { kind: 'text', text: 'a' }]), at)
    expect(text).toContain(`account (Account): ${ACCOUNT_REF} (remembered)`)
    expect(text).not.toContain('visible')
  })

  it('never fills a field the agent marked secret from a plain remembered value', async () => {
    const at = world({ plain: { password: 'shown' } })
    const form = {
      title: 'T',
      description: 'D',
      fields: [{ name: 'password', label: 'Password', secret: true }],
      destination: SITE,
      remember: true,
    }
    expect(names((await suspended(form, at)).card)).toEqual(['password'])
  })

  it('completes without a card when every field was remembered', async () => {
    const at = world({ plain: { who: 'Ada', phone: '123', city: 'Paris' } })
    const segment = await initial(address, at)
    expect(segment).toEqual({
      kind: 'completed',
      value: [
        'Form Shipping address:',
        'who (Name): "Ada" (remembered)',
        'phone (Phone): "123" (remembered)',
        'city (City): "Paris" (remembered)',
      ].join('\n'),
    })
  })

  it('asks every field and reads nothing remembered when the form does not offer to remember', async () => {
    const at = world({ plain: { who: 'Ada', phone: '123', city: 'Paris' } })
    const { card } = await suspended({ ...address, remember: false, destination: SITE }, at)
    expect(names(card)).toEqual(['who', 'phone', 'city'])
    expect(at.reads).toEqual([])
  })

  it('asks every field when what was remembered cannot be read, or nothing to read it is attached', async () => {
    const lost = world({ plain: 'unavailable', secret: 'unavailable' })
    const form = { ...address, destination: SITE }
    expect(names((await suspended(form, lost)).card)).toEqual(['who', 'phone', 'city'])
    const bare = world({ plain: { who: 'Ada' }, ports: false })
    expect(names((await suspended(form, bare)).card)).toEqual(['who', 'phone', 'city'])
  })

  it('declares remember as a flag of form', () => {
    const entry = askCommands.find(item => item.name === 'form')
    const schema = JSON.parse(writeJsonText(entry!.parameters.schema))
    expect(schema.properties.remember).toEqual({ type: 'boolean' })
  })

  it('takes no value to remember from the arguments: remember is a flag', () => {
    expect('failure' in parse({ ...address, remember: { who: 'Ada' } })).toBe(true)
    expect('failure' in parse({ ...address, remembered: { who: 'Ada' } })).toBe(true)
  })
})

describe('remembering what the person filled in', () => {
  const order = {
    title: 'Order',
    description: 'D',
    fields: [
      { name: 'who', label: 'Name' },
      { name: 'count', label: 'How many', kind: 'number' },
      { name: 'gift', label: 'Gift wrap', kind: 'boolean' },
      { name: 'size', label: 'Size', kind: 'choice', values: ['S', 'M'] },
      { name: 'extras', label: 'Extras', kind: 'choices', values: ['Card', 'Bag'] },
      { name: 'card', label: 'Card number', secret: true },
      { name: 'left', label: 'Left out' },
      { name: 'bows', label: 'Bows', kind: 'choices', values: ['Red'] },
    ],
    destination: SITE,
    remember: true,
  }
  const answers = [
    ['who', { kind: 'text', text: 'Ada' }],
    ['count', { kind: 'number', decimal: '2' }],
    ['gift', { kind: 'boolean', value: true }],
    ['size', { kind: 'choice', id: 'v2' }],
    ['extras', { kind: 'choices', ids: ['v1', 'v2'] }],
    ['card', { kind: 'secret', reference: GIVEN }],
    ['left', { kind: 'empty' }],
    ['bows', { kind: 'choices', ids: [] }],
  ] as const

  it('keeps what the person filled in when they tick remember: plain values as the setting, secret ones for the site', async () => {
    const at = world()
    const { state } = await suspended(order, at)
    const text = await resumed(state, filled(true, ...answers), at)
    expect(at.kept).toStrictEqual([
      { who: 'Ada', count: '2', gift: 'true', size: 'M', extras: 'Card, Bag' },
    ])
    expect(at.remembered).toEqual([
      { origin: SITE, values: [{ name: 'card', value: { kind: 'secret', reference: GIVEN } }] },
    ])
    expect(text.split('\n').at(-1)).toBe(
      'Remembered for later forms that offer to remember: who, count, gift, size, extras, card.',
    )
  })

  it('writes nothing when the person does not tick remember', async () => {
    const at = world()
    const { state } = await suspended(order, at)
    const text = await resumed(state, filled(false, ...answers), at)
    expect(at.kept).toEqual([])
    expect(at.remembered).toEqual([])
    expect(text).not.toContain('emembered')
  })

  it('says which values were not remembered when keeping them fails', async () => {
    const at = world({ keep: 'not-remembered' })
    const { state } = await suspended(order, at)
    const text = await resumed(state, filled(true, ...answers), at)
    expect(text.split('\n').slice(-2)).toEqual([
      'Remembered for later forms that offer to remember: card.',
      'Not remembered: who, count, gift, size, extras. A later form may ask for them again.',
    ])
  })

  it('does not remember a value the person made secret on a form without a destination', async () => {
    const at = world()
    const { state } = await suspended(address, at)
    const text = await resumed(
      state,
      filled(true, ['who', { kind: 'secret', reference: GIVEN }], ['phone', { kind: 'empty' }]),
      at,
    )
    expect(at.remembered).toEqual([])
    expect(at.kept).toEqual([])
    expect(text.split('\n').slice(-2)).toEqual([
      expect.stringMatching(/^A value that starts with "secret-ref:" is a token/u),
      'Not remembered: who. A later form may ask for them again.',
    ])
    expect(text).not.toContain('Remembered for later forms')
  })

  it('keeps nothing for the site when the person filled in only plain values', async () => {
    const at = world()
    const { state } = await suspended(order, at)
    await resumed(state, filled(true, ['who', { kind: 'text', text: 'Ada' }]), at)
    expect(at.kept).toStrictEqual([{ who: 'Ada' }])
    expect(at.remembered).toEqual([])
  })

  it('says nothing was remembered where nothing to keep the values is attached', async () => {
    const at = world({ ports: false })
    const { state } = await suspended(order, at)
    const text = await resumed(
      state,
      filled(
        true,
        ['who', { kind: 'text', text: 'Ada' }],
        ['card', { kind: 'secret', reference: GIVEN }],
      ),
      at,
    )
    expect(text.split('\n').at(-1)).toBe(
      'Not remembered: who, card. A later form may ask for them again.',
    )
  })

  it('never keeps anything from the first segment, whatever the arguments say', async () => {
    const at = world({ plain: { who: 'Ada', phone: '1', city: 'P' } })
    await initial(address, at)
    await suspended({ ...order, fields: [...order.fields] }, at)
    expect(at.kept).toEqual([])
    expect(at.remembered).toEqual([])
  })
})

describe('the setting of remembered answers', () => {
  it('is one ordinary tenant preference of Ask: text by field name', () => {
    const author = askToolModule.createAuthor({
      kind: 'object',
      entries: [{ key: 'resultMaxBytes', value: { kind: 'number', lexeme: '4096' } }],
    } as never)
    if ('failure' in author) throw new Error(JSON.stringify(author.failure))
    const settings = author.ok.facts.declarations.settings
    expect(settings?.schema.descriptions).toEqual([
      {
        path: 'rememberedAnswers',
        text: 'The plain values a person chose to remember on a form, by field name.',
      },
    ])
    expect(settings?.items).toEqual([
      expect.objectContaining({
        path: ['rememberedAnswers'],
        category: 'preference',
        sensitive: false,
      }),
    ])
    expect(JSON.parse(writeJsonText(settings!.schema.schema))).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: {
        rememberedAnswers: { type: 'object', additionalProperties: { type: 'string' } },
      },
    })
  })
})

describe('the state of a form that offers to remember', () => {
  const provider = createSchemaProvider({
    maxSnapshots: 8,
    maxConstructDepth: 16,
    maxConstructNodes: 512,
    failureBackoffMs: 0,
    maxAttempts: 1,
  })
  const limits = {
    maxBytes: 65536,
    maxDepth: 8,
    maxItems: 1024,
    maxMembers: 16,
    maxStringLength: 8192,
    maxNumberLength: 32,
  }
  const check = async (value: unknown) =>
    (await validate(provider, askStateSchema.ref, readJsonText(JSON.stringify(value), limits))).kind
  const field = (remembered?: object) => ({
    name: 'card',
    label: 'Card',
    values: [],
    ...(remembered === undefined ? {} : { remembered }),
  })
  const form = (extra: object) => ({
    form: { cardId: 'f1', title: 'T', destination: SITE, fields: [field()], options: [], ...extra },
  })

  it('keeps the site and the remembered values it wrote, and nothing else', async () => {
    const at = world({ secret: { card: CARD_REF } })
    const { state } = await suspended(
      {
        title: 'Pay',
        description: 'D',
        fields: [
          { name: 'holder', label: 'Holder' },
          { name: 'card', label: 'Card', secret: true },
        ],
        destination: SITE,
        remember: true,
      },
      at,
    )
    expect(await check(JSON.parse(new TextDecoder().decode(state)))).toBe('valid')
    expect(await check(form({ destination: null }))).toBe('valid')
    expect(await check(form({ fields: [field({ value: 'x', secret: false })] }))).toBe('valid')
    const { destination: _, ...siteless } = form({}).form
    for (const wrong of [
      { form: siteless },
      form({ destination: 3 }),
      form({ fields: [field({ value: 'x' })] }),
      form({ fields: [field({ value: 'x', secret: false, extra: 1 })] }),
      form({ fields: [field({ value: 3, secret: false })] }),
      form({ fields: [field({ value: 'x', secret: 'yes' })] }),
    ])
      expect(await check(wrong), JSON.stringify(wrong)).toBe('invalid')
  })
})
