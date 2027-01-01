import { expect, it } from 'vitest'
import {
  CardSchema,
  QuestionSchema,
  SubmitReplySchema,
  decideReply,
  mayAnswerOutside,
  type Card,
  type Reply,
} from '../src/index.ts'

const text = (cardId: string) => ({
  cardId,
  title: 't',
  description: 'd',
  declineConsequence: 'c',
})
const option = (id: string) => ({ id, label: id, description: id })
const released = (id: string, lasting: boolean, offered = true) => ({
  ...option(id),
  lasting,
  offered,
  role: id.startsWith('deny') ? 'reject' : 'approve',
})
const OPTIONS = [
  released('deny-once', false),
  released('allow-once', false),
  released('allow-session', true),
  released('deny-session', true),
  released('allow-always', true),
  released('deny-always', true),
]
const KINDS = {
  question: { ...text('c'), kind: 'question', options: [option('yes'), option('no')] },
  release: {
    ...text('c'),
    kind: 'release',
    target: { tool: 'IM', command: 'send', preview: '' },
    arguments: { text: '{}', truncated: false, digest: 'x' },
    origin: { session: 's', agent: 'a' },
    gateTitle: '替你开口',
    options: OPTIONS,
  },
  extension: { ...text('c'), kind: 'extension', options: [option('yes')] },
  form: {
    ...text('c'),
    kind: 'form',
    fields: [
      {
        name: 'city',
        label: '城市',
        description: '',
        kind: 'text',
        values: [],
        required: false,
        secret: false,
      },
    ],
    destination: null,
    remember: false,
    options: [option('yes')],
  },
} as const
type Kind = keyof typeof KINDS
const SAYS = { answerableOutside: true } as const
/** Only an inquiry and a release card can say that they may be answered elsewhere at all. */
const sayable = (kind: Kind): boolean => kind === 'question' || kind === 'release'

const ref = { request: { tenantRef: 't', requestId: 'r' }, cardId: 'c' }
const cardOf = (kind: Kind, says: boolean, more: Readonly<Record<string, unknown>> = {}): Card =>
  CardSchema.parse({
    ref,
    revision: '0',
    kind: 'pending',
    question: { ...KINDS[kind], ...(says ? SAYS : {}) },
    ...more,
  })
const REPLIES: readonly Reply[] = [
  ...['yes', 'nowhere', ...OPTIONS.map(({ id }) => id)].map(
    optionId => ({ kind: 'selection', optionId }) as const,
  ),
  { kind: 'text', text: '周四' },
  { kind: 'decline' },
  { kind: 'form', fields: [], secretFields: [], remember: false },
] as readonly Reply[]
const nameOf = (reply: Reply): string => (reply.kind === 'selection' ? reply.optionId : reply.kind)
const plan = (card: Card, reply: Reply, from: object, more: object = {}) =>
  decideReply({
    card,
    command: SubmitReplySchema.parse({
      protocol: 'hitl/1',
      operation: { tenantRef: 't', actorRef: 'a', operationId: 'o' },
      cardRef: ref,
      expectedRevision: '0',
      reply,
      ...from,
      ...more,
    }),
    wait: 'live',
  })
const OUTSIDE = { from: { kind: 'outside', platform: 'slack/T1' } }

it('takes from outside only the cells that are written down, of every kind, mark and reply', () => {
  const taken = (Object.keys(KINDS) as Kind[]).flatMap(kind =>
    [false, true]
      .filter(says => !says || sayable(kind))
      .flatMap(says =>
        REPLIES.filter(reply => plan(cardOf(kind, says), reply, OUTSIDE).kind === 'ready').map(
          reply => `${kind}${says ? '' : ' not marked'}: ${nameOf(reply)}`,
        ),
      ),
  )
  expect(taken).toEqual([
    'question: yes',
    'question: text',
    'question: decline',
    'release: deny-once',
    'release: allow-once',
  ])
})

it('refuses the rest as what it is, and leaves the card', () => {
  const denied = { kind: 'denied', reason: 'not-answerable-outside' }
  expect(plan(cardOf('question', false), REPLIES[0]!, OUTSIDE)).toEqual(denied)
  expect(plan(cardOf('release', true), { kind: 'decline' }, OUTSIDE)).toEqual(denied)
  expect(plan(cardOf('form', false), { kind: 'decline' }, OUTSIDE)).toEqual(denied)
})

it('changes nothing of a reply given in the application, marked card or not', () => {
  for (const kind of Object.keys(KINDS) as Kind[])
    for (const reply of REPLIES) {
      const before = plan(cardOf(kind, false), reply, {})
      expect(before.kind).not.toBe('denied')
      if (sayable(kind)) expect(plan(cardOf(kind, true), reply, {})).toEqual(before)
    }
})

it('answers from outside what stands first: another draft, and a decision that was made', () => {
  const marked = cardOf('release', true)
  const allow = { kind: 'selection', optionId: 'allow-once' } as Reply
  expect(plan(marked, allow, OUTSIDE, { expectedRevision: '1' })).toEqual({
    kind: 'conflict',
    reason: 'revision-changed',
  })
  const decision = {
    ref: {
      card: ref,
      decisionId: 'd',
      submission: { tenantRef: 't', actorRef: 'a', operationId: 'before' },
    },
    reply: { kind: 'selection', optionId: 'deny-once' },
    basisRef: 'b',
    commitReceipt: 'r',
  }
  const decided = cardOf('release', true, {
    kind: 'decided',
    decision,
    delivery: { kind: 'pending' },
  })
  expect(plan(decided, allow, OUTSIDE)).toMatchObject({ kind: 'already-decided' })
})

it('takes the mark as true or not at all, and where an answer came from with a platform', () => {
  for (const answerableOutside of [false, 'yes', 1])
    expect(QuestionSchema.safeParse({ ...KINDS.question, answerableOutside }).success).toBe(false)
  for (const kind of ['extension', 'form'] as const)
    expect(QuestionSchema.safeParse({ ...KINDS[kind], ...SAYS }).success).toBe(false)
  for (const from of [{ kind: 'outside' }, { kind: 'outside', platform: '' }, { kind: 'app' }])
    expect(() => plan(cardOf('question', true), REPLIES[0]!, { from })).toThrow()
})

it('takes no form from outside, whatever the card is', () => {
  const { question } = cardOf('question', true)
  const form = { kind: 'form', fields: [], secretFields: [], remember: false } as const
  expect(mayAnswerOutside(question, form)).toBe(false)
  expect(mayAnswerOutside(question, { kind: 'decline' })).toBe(true)
})
