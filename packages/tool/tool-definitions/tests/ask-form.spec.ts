import { hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { describe, expect, it } from 'vitest'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { createSchemaProvider, validate } from '@omne-harness/schema-provider'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import type { ToolDecision } from '@omne-harness/tool-contract'
import { askCommands, askExecutor, askToolModule } from '@omne-harness/tool-definitions'
import { askStateSchema } from '../src/ask-protocol.ts'

const context = {
  signal: new AbortController().signal,
  emit: () => Promise.reject(new Error('Ask initial emits nothing.')),
}

function parse(args: unknown) {
  const entry = askCommands.find(item => item.name === 'form')
  if (entry === undefined) throw new Error('Missing command form')
  const text = JSON.stringify(args)
  return entry.codec.parse({ original: text, effective: text, complete: true })
}
async function suspended(args: unknown) {
  const read = parse(args)
  if ('failure' in read) throw new Error(JSON.stringify(read.failure))
  const segment = await askExecutor.initial(read.ok, null, context)
  if ('failure' in segment) throw new Error(JSON.stringify(segment.failure))
  if (segment.ok.kind !== 'suspended') throw new Error('Ask initial must suspend.')
  return segment.ok
}
const resumed = (checkpoint: Uint8Array, response: ToolDecision<unknown>) =>
  askExecutor.resume({ checkpoint, response }, null, context)
const answered = (...answers: readonly object[]): ToolDecision<unknown> => ({
  kind: 'answer',
  value: { answers },
})

const SITE = 'https://shop.example.com'
const signIn = {
  title: 'Sign in to the shop',
  description: 'The order needs your account of the shop.',
  fields: [
    { name: 'account', label: 'Account' },
    { name: 'password', label: 'Password', secret: true, required: true },
    { name: 'plan', label: 'Plan', kind: 'choice', values: ['Free', 'Pro'] },
    { name: 'notify', label: 'Notify me', kind: 'boolean', description: 'An email per order.' },
  ],
  destination: SITE,
  options: [{ label: 'I have no account', description: 'The order is placed as a guest.' }],
}
const one = (field: object, extra: object = {}) => ({
  title: 'T',
  description: 'D',
  fields: [field],
  ...extra,
})
const plain = { name: 'a', label: 'A' }

describe('form', () => {
  it('suspends with one form card: every field in order, the site, and the other way out', async () => {
    const { wait, state } = await suspended(signIn)
    expect(wait.kind).toBe('ask')
    expect(wait.key).toBe('form')
    expect(wait.contract).toBe(hitlDecisionWait)
    const field = (name: string, label: string, extra: object = {}) => ({
      name,
      label,
      description: '',
      kind: 'text',
      values: [],
      required: false,
      secret: false,
      ...extra,
    })
    expect(JSON.parse(writeJsonText(wait.request))).toEqual({
      questions: [
        {
          cardId: 'f1',
          kind: 'form',
          title: 'Sign in to the shop',
          description: 'The order needs your account of the shop.',
          fields: [
            field('account', 'Account'),
            field('password', 'Password', { secret: true, required: true }),
            field('plan', 'Plan', {
              kind: 'choice',
              values: [
                { id: 'v1', label: 'Free' },
                { id: 'v2', label: 'Pro' },
              ],
            }),
            field('notify', 'Notify me', { kind: 'boolean', description: 'An email per order.' }),
          ],
          destination: { kind: 'browser-origin', origin: SITE },
          remember: false,
          options: [
            {
              id: 'o1',
              label: 'I have no account',
              description: 'The order is placed as a guest.',
            },
          ],
          declineConsequence: '不填这张表',
        },
      ],
    })
    expect(JSON.parse(new TextDecoder().decode(state))).toEqual({
      form: {
        cardId: 'f1',
        title: 'Sign in to the shop',
        destination: SITE,
        fields: [
          { name: 'account', label: 'Account', values: [] },
          { name: 'password', label: 'Password', values: [] },
          {
            name: 'plan',
            label: 'Plan',
            values: [
              { id: 'v1', label: 'Free' },
              { id: 'v2', label: 'Pro' },
            ],
          },
          { name: 'notify', label: 'Notify me', values: [] },
        ],
        options: [{ id: 'o1', label: 'I have no account' }],
      },
    })
  })

  it('needs no site and no other way out when no field is secret', async () => {
    const { wait } = await suspended(one(plain))
    const [card] = JSON.parse(writeJsonText(wait.request)).questions
    expect(card.destination).toBeNull()
    expect(card.options).toEqual([])
  })

  it('passes the request schema of the wait with the widest form', async () => {
    const fields = Array.from({ length: 32 }, (_, at) => ({
      name: `f${at}`,
      label: `L${at}`,
      kind: 'choices',
      values: Array.from({ length: 64 }, (_unused, value) => `V${value}`),
      secret: true,
    }))
    const { wait, state } = await suspended({ ...signIn, fields })
    const provider = createSchemaProvider({
      maxSnapshots: 4,
      maxConstructDepth: 16,
      maxConstructNodes: 256,
      failureBackoffMs: 0,
      maxAttempts: 1,
    })
    const read = readJsonText(writeJsonText(wait.request), {
      maxBytes: hitlDecisionWait.request.maxBytes,
      maxDepth: 8,
      maxItems: 32_768,
      maxMembers: 16,
      maxStringLength: 8192,
      maxNumberLength: 32,
    })
    expect((await validate(provider, hitlDecisionWait.request.ref, read)).kind).toBe('valid')
    expect(state.byteLength).toBeLessThanOrEqual(askExecutor.checkpoint.maxBytes)
    const kept = readJsonText(new TextDecoder().decode(state), {
      maxBytes: askExecutor.checkpoint.maxBytes,
      maxDepth: 8,
      maxItems: 32_768,
      maxMembers: 16,
      maxStringLength: 8192,
      maxNumberLength: 32,
    })
    expect((await validate(provider, askStateSchema.ref, kept)).kind).toBe('valid')
  })

  it.each([
    ['no field', { ...signIn, fields: [] }, 'fields: it takes at least 1 items'],
    [
      'thirty-three fields',
      {
        ...signIn,
        fields: Array.from({ length: 33 }, (_, at) => ({ name: `f${at}`, label: 'L' })),
      },
      'fields: it takes at most 32 items',
    ],
    [
      'a field without a label',
      one({ name: 'a' }),
      'fields[0].label: it is missing; it takes text in quotes',
    ],
    [
      'a field name with a capital',
      one({ name: 'Account', label: 'A' }),
      'fields[0].name: it takes text of the form ^[a-z][a-z0-9_]{0,63}$',
    ],
    [
      'a blank field label',
      one({ name: 'a', label: ' ' }),
      'fields[0].label: it must be text that is not blank',
    ],
    [
      'a field label of 257 characters',
      one({ name: 'a', label: 'l'.repeat(257) }),
      'fields[0].label: it takes at most 256 characters',
    ],
    [
      'a blank value',
      one({ ...plain, kind: 'choice', values: ['x', ' '] }),
      'fields[0].values[1]: it must be text that is not blank',
    ],
    [
      'a value of 257 characters',
      one({ ...plain, kind: 'choice', values: ['v'.repeat(257)] }),
      'fields[0].values[0]: it takes at most 256 characters',
    ],
    [
      'a site of another scheme',
      one(plain, { destination: 'ftp://shop.example.com' }),
      'destination: it takes the origin of a website, with no path or slash after it, such as https://example.com',
    ],
    [
      'a blank description',
      one(plain, { description: ' ' }),
      'description: it must be text that is not blank',
    ],
    [
      'a description of 4097 characters',
      one(plain, { description: 'd'.repeat(4097) }),
      'description: it takes at most 4096 characters',
    ],
    [
      'a blank description of another way out',
      one(plain, { options: [{ label: 'L', description: ' ' }] }),
      'options[0].description: it must be text that is not blank',
    ],
    [
      'a blank label of another way out',
      one(plain, { options: [{ label: ' ', description: 'D' }] }),
      'options[0].label: it must be text that is not blank',
    ],
    ['a blank title', one(plain, { title: ' ' }), 'title: it must be text that is not blank'],
    [
      'a field name of sixty-five characters',
      one({ name: 'a'.repeat(65), label: 'A' }),
      'fields[0].name: it takes text of the form ^[a-z][a-z0-9_]{0,63}$',
    ],
    [
      'a repeated field name',
      { title: 'T', description: 'D', fields: [plain, plain] },
      'fields[1].name: it stands there twice; make each different',
    ],
    [
      'a field of another kind',
      one({ ...plain, kind: 'date' }),
      'fields[0].kind: it takes one of "text", "number", "boolean", "choice", "choices"',
    ],
    [
      'a choice field without values',
      one({ ...plain, kind: 'choice' }),
      'fields[0].values: it takes from 1 to 64 items',
    ],
    [
      'a choice field with no value',
      one({ ...plain, kind: 'choice', values: [] }),
      'fields[0].values: it takes from 1 to 64 items',
    ],
    [
      'a text field with values',
      one({ ...plain, values: ['x'] }),
      'fields[0].values: it does not go with this kind; leave it out',
    ],
    [
      'sixty-five values',
      one({ ...plain, kind: 'choices', values: Array.from({ length: 65 }, (_, at) => `V${at}`) }),
      'fields[0].values: it takes at most 64 items',
    ],
    [
      'a repeated value',
      one({ ...plain, kind: 'choice', values: ['x', 'x'] }),
      'fields[0].values[1]: it stands there twice; make each different',
    ],
    [
      'a value that is not text',
      one({ ...plain, kind: 'choice', values: [1] }),
      'fields[0].values[0]: it takes text in quotes',
    ],
    [
      'required given as text',
      one({ ...plain, required: 'yes' }),
      'fields[0].required: it takes true or false',
    ],
    [
      'secret given as text',
      one({ ...plain, secret: 'yes' }),
      'fields[0].secret: it takes true or false',
    ],
    [
      'an extra member of a field',
      one({ ...plain, x: 1 }),
      'fields[0].x: there is no such field here; leave it out',
    ],
    [
      'a field description of 1025 characters',
      one({ ...plain, description: 'd'.repeat(1025) }),
      'fields[0].description: it takes at most 1024 characters',
    ],
    [
      'a secret field and no site',
      one({ ...plain, secret: true }),
      'destination: it is missing; a form with a secret field names the website it is for',
    ],
    [
      'a site with a path',
      one(plain, { destination: `${SITE}/login` }),
      'destination: it takes the origin of a website, with no path or slash after it, here https://shop.example.com',
    ],
    [
      'a site that is no web origin',
      one(plain, { destination: 'file:///etc' }),
      'destination: it takes the origin of a website, with no path or slash after it, such as https://example.com',
    ],
    [
      'a site that is not a URL',
      one(plain, { destination: 'the shop' }),
      'destination: it takes the origin of a website, with no path or slash after it, such as https://example.com',
    ],
    [
      'a title of 257 characters',
      one(plain, { title: 't'.repeat(257) }),
      'title: it takes at most 256 characters',
    ],
    [
      'no description',
      { title: 'T', fields: [plain] },
      'description: it is missing; it takes text in quotes',
    ],
    [
      'a repeated label of another way out',
      one(plain, { options: [signIn.options[0], signIn.options[0]] }),
      'options[1].label: it stands there twice; make each different',
    ],
    [
      'five other ways out',
      one(plain, {
        options: Array.from({ length: 5 }, (_, at) => ({ label: `L${at}`, description: 'D' })),
      }),
      'options: it takes at most 4 items',
    ],
    [
      'an extra member',
      one(plain, { remembered: { a: 'x' } }),
      'remembered: there is no such field here; leave it out',
    ],
  ])('refuses %s', (_name, args, reason) => {
    expect(parse(args)).toMatchObject({ failure: { kind: 'invalid', reason } })
  })

  it('refuses an invalid form in initial too, without a wait', async () => {
    expect(
      await askExecutor.initial(
        {
          command: 'form',
          title: 'T',
          description: 'D',
          fields: [],
          destination: null,
          options: [],
          remember: false,
        },
        null,
        context,
      ),
    ).toEqual({
      failure: {
        kind: 'invalid',
        problems: [{ at: 'fields', got: '0 items', takes: 'it takes from 1 to 32 items' }],
      },
    })
  })
})

describe('the result of a form', () => {
  const TOKEN = 'secret-ref:human-intervention:Ym9keQ'
  const every = {
    title: 'Order details',
    description: 'D',
    fields: [
      { name: 'who', label: 'Name' },
      { name: 'count', label: 'How many', kind: 'number' },
      { name: 'gift', label: 'Gift wrap', kind: 'boolean' },
      { name: 'size', label: 'Size', kind: 'choice', values: ['S', 'M "wide"'] },
      { name: 'extras', label: 'Extras', kind: 'choices', values: ['Card', 'Bag', 'Bow'] },
      { name: 'card', label: 'Card number', secret: true },
      { name: 'note', label: 'Note' },
      { name: 'left', label: 'Left out' },
    ],
    destination: SITE,
    options: [{ label: 'Ask me later', description: 'D' }],
  }
  const fields = (...items: readonly (readonly [string, object])[]) => ({
    cardId: 'f1',
    kind: 'form',
    fields: items.map(([name, value]) => ({ name, value })),
  })

  it('writes one line per field in card order: the value, the token of a secret value, or not filled', async () => {
    const { state } = await suspended(every)
    const answer = await resumed(
      state,
      answered(
        fields(
          ['card', { kind: 'secret', reference: TOKEN }],
          ['who', { kind: 'text', text: 'Ada "A"\nLovelace' }],
          ['count', { kind: 'number', decimal: '2' }],
          ['gift', { kind: 'boolean', value: false }],
          ['size', { kind: 'choice', id: 'v2' }],
          ['extras', { kind: 'choices', ids: ['v3', 'v1'] }],
          ['note', { kind: 'empty' }],
        ),
      ),
    )
    expect(answer).toEqual({
      ok: {
        kind: 'completed',
        value: [
          'Form Order details:',
          'who (Name): "Ada \\"A\\"\\nLovelace"',
          'count (How many): 2',
          'gift (Gift wrap): false',
          'size (Size): "M \\"wide\\""',
          'extras (Extras): "Bow", "Card"',
          `card (Card number): ${TOKEN}`,
          'note (Note): not filled',
          'left (Left out): not filled',
          'A value that starts with "secret-ref:" is a token. It stands for a value that you cannot read. Give the token to a command that takes a secret reference. The token is valid during this turn only.',
        ].join('\n'),
      },
    })
  })

  it('says nothing about tokens when no value is secret, and reads no choice as not filled', async () => {
    const { state } = await suspended(every)
    const answer = await resumed(state, answered(fields(['extras', { kind: 'choices', ids: [] }])))
    if ('failure' in answer || answer.ok.kind !== 'completed') throw new Error('must complete')
    expect(answer.ok.value).not.toContain('token')
    expect(answer.ok.value).toContain('extras (Extras): not filled')
  })

  it.each([
    [
      'the person wrote instead',
      answered({ cardId: 'f1', kind: 'text', text: 'Call me.' }),
      'Form Order details: the person did not fill in the form and wrote: "Call me."',
    ],
    [
      'the person took another way out',
      answered({ cardId: 'f1', kind: 'selection', optionId: 'o1' }),
      'Form Order details: the person did not fill in the form and chose "Ask me later"',
    ],
    ['no-answer', { kind: 'no-answer' } as const, 'The person did not fill in the form.'],
    ['declined', { kind: 'declined' } as const, 'The person declined to reply.'],
  ])('has one sentence when %s', async (_name, response, value) => {
    const { state } = await suspended(every)
    expect(await resumed(state, response)).toEqual({ ok: { kind: 'completed', value } })
  })

  it.each([
    ['no answer in the batch', []],
    ['two answers', [fields(), fields()]],
    ['an answer for another card', [{ ...fields(), cardId: 'f2' }]],
    ['an answer of the kind of no card', [{ cardId: 'f1', kind: 'no-answer' }]],
    ['a field that the form does not have', [fields(['other', { kind: 'empty' }])]],
    ['a field answered twice', [fields(['who', { kind: 'empty' }], ['who', { kind: 'empty' }])]],
    ['a choice that the field does not have', [fields(['size', { kind: 'choice', id: 'v9' }])]],
    [
      'one of several choices that the field does not have',
      [fields(['extras', { kind: 'choices', ids: ['v1', 'v9'] }])],
    ],
    [
      'another way out that the form does not have',
      [{ cardId: 'f1', kind: 'selection', optionId: 'o9' }],
    ],
    ['a value of no kind', [fields(['who', { kind: 'date' }])]],
  ])('rejects %s', async (_name, answers) => {
    const { state } = await suspended(every)
    expect(await resumed(state, answered(...answers))).toEqual({
      failure: {
        kind: 'fault',
        what: 'the answer that came back does not fit what was asked, so it cannot be used',
        effect: 'done',
      },
    })
  })

  it('says for a closed wait that the form was not filled in', async () => {
    expect((await suspended(every)).closedResult).toBe(
      'The form was not filled in: it was closed before the person answered.',
    )
  })
})

describe('the Ask command tool with form', () => {
  const author = () => {
    const read = readJsonText('{"resultMaxBytes":65536}', {
      maxBytes: 1024,
      maxDepth: 4,
      maxItems: 16,
      maxMembers: 16,
      maxStringLength: 64,
      maxNumberLength: 32,
    })
    if (read.kind !== 'ok') throw new Error('fixture construction')
    const made = askToolModule.createAuthor(read.value)
    if ('failure' in made) throw new Error(JSON.stringify(made.failure))
    return made.ok
  }

  it('runs form with the same executor and wait as ask, ungated, where a person answers', () => {
    const registration = readToolRegistration(author())
    if (registration?.kind !== 'commands') throw new Error('Ask must be a command tool')
    const operations = new Map(registration.operations)
    expect([...operations.keys()]).toEqual(['ask', 'form'])
    expect(operations.get('form')?.segments).toBe(askExecutor)
    expect(operations.get('form')?.author.waits).toEqual([hitlDecisionWait])
    const shape = author().facts.implements
    if (shape.kind !== 'commands') throw new Error('Ask must be a command tool')
    expect(shape.commands.map(command => [command.name, command.release])).toEqual([
      ['ask', { gate: null }],
      ['form', { gate: null }],
    ])
    expect(shape.commands.map(command => command.conditions)).toEqual([
      ['person-answers'],
      ['person-answers'],
    ])
  })

  it('tells when to use a form, and what a secret field gives back', () => {
    const shape = author().facts.implements
    if (shape.kind !== 'commands') throw new Error('Ask must be a command tool')
    expect(shape.guide).toContain('Use form when the answer is several values to fill in')
    expect(shape.guide).toContain('you get a token in place of the value')
    expect(author().facts.description).toContain('fill in a form')
  })
})
