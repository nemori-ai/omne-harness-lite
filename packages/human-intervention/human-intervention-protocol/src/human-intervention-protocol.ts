import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<
  Record<string, { readonly rule: Rule; readonly optional?: true; readonly since?: number }>
>

const text = { kind: 'text' } as const
const flag = { kind: 'boolean' } as const
const tenant = { kind: 'tenant' } as const
const session = { kind: 'session' } as const
const revision = { kind: 'revision' } as const
const nothing = { kind: 'null' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const nullable = <const R extends Rule>(rule: R) =>
  ({ kind: 'one-of', rules: [rule, nothing] }) as const

const some = <const R extends Rule>(item: R, max: number) => ({ kind: 'array', item, max }) as const

const empty = ruleCodec(object({}))
const limited = ruleCodec(
  object({ resource: { rule: text }, limit: { rule: { kind: 'positive-integer' } } }),
)

const cardRef = object({
  request: { rule: object({ tenantRef: { rule: text }, requestId: { rule: text } }) },
  cardId: { rule: text },
})

const reply = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('selection') }, optionId: { rule: text } }),
    object({ kind: { rule: literal('text') }, text: { rule: text } }),
    object({ kind: { rule: literal('decline') } }),
  ],
} as const

const FORM_FIELDS = 32
const FORM_VALUES = 64
const plainValues = [
  object({ kind: { rule: literal('text') }, text: { rule: text } }),
  object({ kind: { rule: literal('number') }, decimal: { rule: text } }),
  object({ kind: { rule: literal('boolean') }, value: { rule: flag } }),
  object({ kind: { rule: literal('choice') }, id: { rule: text } }),
  object({ kind: { rule: literal('choices') }, ids: { rule: some(text, FORM_VALUES) } }),
  object({ kind: { rule: literal('empty') } }),
] as const
const valuesOf = <const R extends Rule>(value: R) =>
  some(object({ name: { rule: text }, value: { rule: value } }), FORM_FIELDS)
const formInputs = valuesOf({ kind: 'one-of', rules: plainValues })
const formAnswers = valuesOf({
  kind: 'one-of',
  rules: [...plainValues, object({ kind: { rule: literal('secret') } })],
})
const secretFields = some(text, FORM_FIELDS)
const formReply = object({
  kind: { rule: literal('form') },
  fields: { rule: formAnswers },
  secretFields: { rule: secretFields },
  remember: { rule: flag },
})
const kept = { kind: 'one-of', rules: [...reply.rules, formReply] } as const

const originKinds = literal('tool', 'agent-extension', 'admission')

const filter = object({
  states: {
    rule: {
      kind: 'array',
      item: literal('pending', 'decided', 'invalidated'),
      nonempty: true,
      max: 3,
    },
  },
  originKind: { rule: originKinds, optional: true },
  sessionRef: { rule: session, optional: true },
  delivery: { rule: literal('pending', 'accepted', 'superseded'), optional: true },
})

const listCards = object({
  tenant: { rule: tenant },
  filter: { rule: filter },
  cursor: { rule: nullable(text) },
  limit: { rule: { kind: 'page-limit' } },
})

const readCard = object({ tenant: { rule: tenant }, card: { rule: cardRef } })

const submission = object({
  tenant: { rule: tenant },
  card: { rule: cardRef },
  expectedRevision: { rule: revision },
  reply: { rule: reply },
  replyId: { rule: text },
})

const formHead = {
  tenant: { rule: tenant },
  card: { rule: cardRef },
  expectedRevision: { rule: revision },
  replyId: { rule: text },
  secretFields: { rule: secretFields },
  remember: { rule: flag },
} as const
const formSubmission = object({ ...formHead, fields: { rule: formInputs } })
const formRecall = object({ ...formHead, fields: { rule: formAnswers } })

const option = {
  id: { rule: text },
  label: { rule: text },
  description: { rule: text },
  role: { rule: literal('approve', 'reject'), optional: true },
} as const
const detailRow = object({
  label: { rule: text },
  value: { rule: { kind: 'one-of', rules: [text, { kind: 'array', item: text, nonempty: true }] } },
})
const cardDetail = object({
  state: { rule: literal('given') },
  rows: { rule: { kind: 'array', item: detailRow, nonempty: true } },
  typed: { rule: object({ kind: { rule: text }, value: { rule: text } }), optional: true },
})
const releaseDetail = {
  kind: 'one-of',
  rules: [cardDetail, object({ state: { rule: literal('unavailable') } })],
} as const
const questionFields = {
  cardId: { rule: text },
  title: { rule: text },
  description: { rule: text },
  declineConsequence: { rule: text },
} as const
/** What whoever made a card wrote on it where it may be answered outside the application. */
const outsideToo = {
  answerableOutside: { rule: { kind: 'literal', values: [true] }, optional: true, since: 4 },
} as const
const question = {
  kind: 'one-of',
  rules: [
    object({
      ...questionFields,
      ...outsideToo,
      kind: { rule: literal('question') },
      detail: { rule: cardDetail, optional: true },
      options: { rule: { kind: 'array', item: object(option) } },
    }),
    object({
      ...questionFields,
      kind: { rule: literal('extension') },
      options: { rule: { kind: 'array', item: object(option) } },
    }),
    object({
      ...questionFields,
      ...outsideToo,
      kind: { rule: literal('release') },
      target: {
        rule: object({
          tool: { rule: text },
          command: { rule: nullable(text) },
          preview: { rule: { kind: 'string' } },
        }),
      },
      arguments: {
        rule: object({
          text: { rule: text },
          truncated: { rule: { kind: 'boolean' } },
          digest: { rule: text },
        }),
      },
      origin: {
        rule: object({
          session: { rule: text },
          agent: { rule: text },
          program: { rule: { kind: 'literal', values: [true] }, optional: true },
        }),
      },
      gateTitle: { rule: text },
      because: { rule: text, optional: true, since: 3 },
      gate: {
        rule: object({
          capabilityId: { rule: text },
          enforcementKey: { rule: text },
          basis: { rule: text },
        }),
        optional: true,
      },
      boundTarget: { rule: text, optional: true },
      detail: { rule: releaseDetail, optional: true },
      options: {
        rule: {
          kind: 'array',
          item: object({
            ...option,
            offered: { rule: { kind: 'boolean' } },
            lasting: { rule: { kind: 'boolean' } },
          }),
        },
      },
    }),
    object({
      ...questionFields,
      kind: { rule: literal('form') },
      fields: {
        rule: {
          kind: 'array',
          item: object({
            name: { rule: text },
            label: { rule: text },
            description: { rule: { kind: 'string' } },
            kind: { rule: literal('text', 'number', 'boolean', 'choice', 'choices') },
            values: {
              rule: some(object({ id: { rule: text }, label: { rule: text } }), FORM_VALUES),
            },
            required: { rule: flag },
            secret: { rule: flag },
          }),
          nonempty: true,
          max: FORM_FIELDS,
        },
      },
      destination: {
        rule: nullable(
          object({ kind: { rule: literal('browser-origin') }, origin: { rule: text } }),
        ),
      },
      remember: { rule: flag },
      options: { rule: { kind: 'array', item: object(option) } },
    }),
  ],
} as const

const submissionRef = object({
  tenantRef: { rule: text },
  actorRef: { rule: text },
  operationId: { rule: text },
})
const decisionRef = object({
  card: { rule: cardRef },
  decisionId: { rule: text },
  submission: { rule: submissionRef },
})
const decision = object({
  ref: { rule: decisionRef },
  reply: { rule: kept },
  basisRef: { rule: text },
  commitReceipt: { rule: text },
  /** Left out for a decision made in the application. */
  from: {
    rule: object({ kind: { rule: literal('outside') }, platform: { rule: text } }),
    optional: true,
    since: 4,
  },
})
const delivery = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('pending') } }),
    object({ kind: { rule: literal('accepted', 'superseded') }, receiptRef: { rule: text } }),
  ],
} as const

const cardFields = {
  ref: { rule: cardRef },
  revision: { rule: revision },
  question: { rule: question },
} as const
const card = {
  kind: 'one-of',
  rules: [
    object({ ...cardFields, kind: { rule: literal('pending') } }),
    object({
      ...cardFields,
      kind: { rule: literal('decided') },
      decision: { rule: decision },
      delivery: { rule: delivery },
    }),
    object({
      ...cardFields,
      kind: { rule: literal('invalidated') },
      reason: { rule: literal('cancelled', 'archived', 'origin-terminal', 'continuity-lost') },
      terminalEvidenceRef: { rule: text },
    }),
  ],
} as const

const origin = object({
  kind: { rule: originKinds },
  sessionRef: { rule: text, optional: true },
  runRef: { rule: text, optional: true },
  toolCallRef: { rule: text, optional: true },
})
const item = object({
  card: { rule: card },
  origin: { rule: origin },
  displayContext: { rule: text },
  askedAt: { rule: text, optional: true },
})

const cardPage = object({
  items: { rule: { kind: 'array', item } },
  next: { rule: nullable(text) },
  snapshotRef: { rule: text },
  completeness: { rule: literal('complete', 'partial') },
})

const replyResult = {
  kind: 'one-of',
  rules: [
    object({
      kind: { rule: literal('decided') },
      decisionRef: { rule: decisionRef },
      revision: { rule: revision },
      delivery: { rule: literal('pending', 'accepted') },
    }),
    object({ kind: { rule: literal('already-decided') }, decision: { rule: decision } }),
    object({ kind: { rule: literal('invalidated') }, reason: { rule: text } }),
  ],
} as const

const observeCardsOpen = object({ tenant: { rule: tenant } })
const observeCardsFrame = object({ kind: { rule: literal('changed') } })

export const humanInterventionProtocol = defineProtocol({
  name: 'human-intervention',
  major: 3,
  operations: {
    'list-cards': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(listCards),
      outcomes: {
        succeeded: ruleCodec(cardPage),
        invalid: empty,
        limited,
        conflict: empty,
      },
    },
    'read-card': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(readCard),
      outcomes: {
        succeeded: ruleCodec(object({ item: { rule: item } })),
        invalid: empty,
        limited,
      },
    },
    'submit-reply': {
      identity: 'login',
      effect: 'commit',
      byPerson: true,
      limit: 'small',
      body: ruleCodec(submission),
      outcomes: {
        succeeded: ruleCodec(replyResult),
        invalid: ruleCodec(object({ reason: { rule: text, optional: true, since: 2 } })),
        limited,
        conflict: empty,
      },
    },
    'query-submit-reply': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(submission),
      outcomes: {
        succeeded: ruleCodec(replyResult),
        'not-committed': empty,
        invalid: empty,
        limited,
        conflict: empty,
        unknown: true,
      },
    },
    'submit-form': {
      identity: 'login',
      effect: 'commit',
      byPerson: true,
      limit: 'input',
      body: ruleCodec(formSubmission),
      outcomes: {
        succeeded: ruleCodec(replyResult),
        invalid: ruleCodec(object({ reason: { rule: text } })),
        limited,
        conflict: empty,
      },
    },
    'query-submit-form': {
      identity: 'login',
      effect: 'read',
      limit: 'input',
      body: ruleCodec(formRecall),
      outcomes: {
        succeeded: ruleCodec(replyResult),
        'not-committed': empty,
        invalid: empty,
        limited,
        conflict: empty,
        unknown: true,
      },
    },
  },
  observations: {
    'observe-cards': {
      identity: 'login',
      open: ruleCodec(observeCardsOpen),
      frame: ruleCodec(observeCardsFrame),
      ends: [],
    },
  },
})

export type HumanInterventionProtocol = typeof humanInterventionProtocol
export type HumanInterventionCardPage = RuleValue<typeof cardPage>
export type HumanInterventionCardItem = RuleValue<typeof item>
export type HumanInterventionReplyResult = RuleValue<typeof replyResult>
