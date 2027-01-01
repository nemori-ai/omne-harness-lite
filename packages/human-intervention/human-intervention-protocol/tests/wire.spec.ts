import { describe, expect, it } from 'vitest'
import { humanInterventionProtocol } from '@omne-harness/human-intervention-protocol'
import { revisionOf } from '@omne-harness/public-contract'
import { expectRoundTrip, readSample, session, tenant, writeSample } from './fixtures/samples.ts'

const operations = humanInterventionProtocol.operations
type Name = keyof typeof operations

const cardRef = { request: { tenantRef: tenant, requestId: 'request-1' }, cardId: 'card-1' }
const pick = { kind: 'selection', optionId: 'yes' }
const text = { kind: 'text', text: 'not now' }
const decline = { kind: 'decline' }
const submission = {
  tenant,
  card: cardRef,
  expectedRevision: '0',
  reply: pick,
  replyId: 'reply-1',
}
const question = {
  cardId: 'card-1',
  title: 'Delete the files?',
  description: 'The tool deletes 3 files',
  declineConsequence: 'The tool does not run',
}
const extension = {
  ...question,
  kind: 'extension',
  options: [{ id: 'yes', label: 'Yes', description: 'Delete' }],
}
const asking = {
  ...question,
  kind: 'question',
  options: [{ id: 'a', label: 'A', description: 'The first' }],
}
const release = {
  ...question,
  kind: 'release',
  target: { tool: 'Shell', command: null, preview: '' },
  arguments: { text: '{"cmd":"ls"}', truncated: false, digest: 'digest-1' },
  origin: { session: 'ses-1', agent: 'exe-1' },
  gateTitle: '调用',
  options: [
    {
      id: 'deny-once',
      label: 'No',
      description: 'This call does not run',
      offered: true,
      lasting: false,
    },
    {
      id: 'allow-once',
      label: 'Yes',
      description: 'This call runs once',
      offered: false,
      lasting: false,
    },
  ],
}
const given = {
  state: 'given',
  rows: [
    { label: '收件人', value: '你' },
    { label: '标签', value: ['a', 'b'] },
  ],
  typed: { kind: 'test.release@1', value: '{"title":"T"}' },
}
const largest = {
  state: 'given',
  rows: Array.from({ length: 24 }, () => ({
    label: '标'.repeat(40),
    value: Array.from({ length: 12 }, () => '字'.repeat(25)),
  })),
  typed: { kind: 'test.release@1', value: `[${'1,'.repeat(1999)}1]` },
}
const formField = (name: string, extra: object = {}) => ({
  name,
  label: `Field ${name}`,
  description: '',
  kind: 'text',
  values: [],
  required: false,
  secret: false,
  ...extra,
})
const form = {
  ...question,
  kind: 'form',
  fields: [
    formField('account', { required: true }),
    formField('password', { secret: true, description: 'Of the shop.' }),
    formField('plan', { kind: 'choice', values: [{ id: 'v1', label: 'Free' }] }),
  ],
  destination: { kind: 'browser-origin', origin: 'https://shop.example.com' },
  remember: false,
  options: [{ id: 'o1', label: 'No account', description: 'Order as a guest' }],
}
const plainForm = {
  ...form,
  fields: [formField('note')],
  destination: null,
  remember: true,
  options: [],
}
const everyValue = [
  { name: 'a', value: { kind: 'text', text: 'ada' } },
  { name: 'b', value: { kind: 'number', decimal: '-1.5' } },
  { name: 'c', value: { kind: 'boolean', value: false } },
  { name: 'd', value: { kind: 'choice', id: 'v1' } },
  { name: 'e', value: { kind: 'choices', ids: ['v1', 'v2'] } },
  { name: 'f', value: { kind: 'empty' } },
]
const secretMark = { name: 'g', value: { kind: 'secret' } }
const formReply = {
  kind: 'form',
  fields: [...everyValue, secretMark],
  secretFields: ['g'],
  remember: false,
}
const formSubmission = {
  tenant,
  card: cardRef,
  expectedRevision: '0',
  replyId: 'reply-1',
  fields: everyValue,
  secretFields: ['a'],
  remember: true,
}
const formRecall = { ...formSubmission, fields: [...everyValue, secretMark] }
const OUTSIDE = { kind: 'outside', platform: 'slack/T1' }
const submissionRef = { tenantRef: tenant, actorRef: 'actor-1', operationId: 'operation-1' }
const decisionRef = { card: cardRef, decisionId: 'decision-1', submission: submissionRef }
const decision = { ref: decisionRef, reply: pick, basisRef: 'basis-1', commitReceipt: 'receipt-1' }
const head = { ref: cardRef, revision: '3' }
const origin = { kind: 'tool', sessionRef: session, runRef: 'run-1', toolCallRef: 'call-1' }
const item = (card: object, own: object = origin) => ({
  card,
  origin: own,
  displayContext: 'a tool call in a session',
})
const pending = { ...head, question: extension, kind: 'pending' }
const decided = {
  ...head,
  question: asking,
  kind: 'decided',
  decision,
  delivery: { kind: 'accepted', receiptRef: 'receipt-2' },
}
const invalidated = {
  ...head,
  question: extension,
  kind: 'invalidated',
  reason: 'origin-terminal',
  terminalEvidenceRef: 'evidence-1',
}

const replyResults = [
  { kind: 'decided', decisionRef, revision: '4', delivery: 'pending' },
  { kind: 'decided', decisionRef, revision: '4', delivery: 'accepted' },
  { kind: 'already-decided', decision },
  { kind: 'invalidated', reason: 'cancelled' },
]

const validBodies: Readonly<Record<Name, readonly object[]>> = {
  'list-cards': [
    { tenant, filter: { states: ['pending'] }, cursor: null, limit: 20 },
    {
      tenant,
      filter: {
        states: ['pending', 'decided', 'invalidated'],
        originKind: 'admission',
        sessionRef: session,
        delivery: 'superseded',
      },
      cursor: 'page-2',
      limit: 5,
    },
  ],
  'read-card': [{ tenant, card: cardRef }],
  'submit-reply': [submission, { ...submission, reply: text }, { ...submission, reply: decline }],
  'query-submit-reply': [submission],
  'submit-form': [formSubmission, { ...formSubmission, fields: [], secretFields: [] }],
  'query-submit-form': [formRecall, formSubmission],
}

const invalidBodies: Readonly<Record<Name, readonly object[]>> = {
  'list-cards': [
    { tenant, filter: { states: [] }, cursor: null, limit: 20 },
    {
      tenant,
      filter: { states: ['pending', 'pending', 'decided', 'invalidated'] },
      cursor: null,
      limit: 20,
    },
    { tenant, filter: { states: ['open'] }, cursor: null, limit: 20 },
    { tenant, filter: { states: ['pending'] }, cursor: null, limit: 0 },
    { tenant, filter: { states: ['pending'] }, limit: 20 },
    { tenant, filter: { states: ['pending'], sessionRef: 'short' }, cursor: null, limit: 20 },
    { tenant, filter: { states: ['pending'] }, cursor: null, limit: 20, locationRef: 'other' },
    { tenant: 'not-a-tenant', filter: { states: ['pending'] }, cursor: null, limit: 20 },
  ],
  'read-card': [
    { tenant, card: { ...cardRef, cardId: 7 } },
    { tenant, card: cardRef, extra: 1 },
  ],
  'submit-reply': [
    { ...submission, expectedRevision: '01' },
    { ...submission, expectedRevision: 'x' },
    { ...submission, reply: { kind: 'selection' } },
    { ...submission, reply: { kind: 'shrug' } },
    { ...submission, operationId: 'forged' },
    // Where an answer came from is the assembly's to write, and nobody's to say here.
    { ...submission, from: OUTSIDE },
    { tenant, card: cardRef, expectedRevision: '0', reply: pick },
    { ...submission, reply: formReply },
    { ...submission, reply: { kind: 'form', fields: [], secretFields: [], remember: false } },
  ],
  'query-submit-reply': [
    { ...submission, replyId: undefined },
    { ...submission, reply: formReply },
  ],
  'submit-form': [
    { ...formSubmission, fields: [secretMark] },
    { ...formSubmission, fields: [{ name: 'a', value: { kind: 'date', day: '1' } }] },
    { ...formSubmission, fields: [{ name: 'a', value: { kind: 'boolean', value: 'yes' } }] },
    { ...formSubmission, fields: Array.from({ length: 33 }, () => everyValue[5]) },
    { ...formSubmission, secretFields: Array.from({ length: 33 }, () => 'a') },
    { ...formSubmission, remember: undefined },
    { ...formSubmission, replyId: undefined },
    { ...formSubmission, reply: pick },
    { ...formSubmission, expectedRevision: '01' },
  ],
  'query-submit-form': [
    { ...formRecall, replyId: undefined },
    { ...formRecall, fields: [{ name: 'g', value: { kind: 'secret', text: 'hunter2' } }] },
  ],
}

const successBodies: Readonly<Record<Name, readonly object[]>> = {
  'list-cards': [
    { items: [], next: null, snapshotRef: 'snapshot-1', completeness: 'complete' },
    {
      items: [
        item(pending),
        item(decided, { kind: 'admission', sessionRef: session }),
        item(invalidated, { kind: 'agent-extension', sessionRef: session }),
      ],
      next: 'cursor-2',
      snapshotRef: 'snapshot-2',
      completeness: 'partial',
    },
  ],
  'read-card': [
    { item: item(pending) },
    { item: item({ ...pending, question: asking }) },
    { item: item({ ...pending, question: release }) },
    { item: item({ ...pending, question: { ...release, answerableOutside: true } }) },
    { item: item({ ...pending, question: { ...release, detail: given } }) },
    {
      item: item({
        ...pending,
        question: { ...release, origin: { ...release.origin, program: true } },
      }),
    },
    { item: item({ ...pending, question: { ...release, detail: largest } }) },
    { item: item({ ...pending, question: { ...release, detail: { state: 'unavailable' } } }) },
    { item: item({ ...pending, question: { ...release, boundTarget: 'https://example.com' } }) },
    { item: item({ ...pending, question: { ...asking, detail: given } }) },
    { item: item({ ...pending, question: form }) },
    { item: item({ ...pending, question: plainForm }) },
    { item: item({ ...decided, question: form, decision: { ...decision, reply: formReply } }) },
  ],
  'submit-reply': replyResults,
  'query-submit-reply': replyResults,
  'submit-form': [
    ...replyResults,
    { kind: 'already-decided', decision: { ...decision, reply: formReply } },
  ],
  'query-submit-form': replyResults,
}

const invalidSuccess: Readonly<Record<Name, readonly object[]>> = {
  'list-cards': [
    { items: [], next: null, snapshotRef: 'snapshot-1' },
    { items: [], next: null, snapshotRef: 'snapshot-1', completeness: 'full' },
    {
      items: [item({ ...pending, kind: 'archived' })],
      next: null,
      snapshotRef: 'snapshot-1',
      completeness: 'complete',
    },
  ],
  'read-card': [
    { item: item(pending, { kind: 'person' }) },
    { item: item({ ...pending, revision: 'three' }) },
    { item: { card: pending, origin } },
    {
      item: item({
        ...pending,
        question: { ...release, options: [{ id: 'deny-once', label: 'No', description: 'No' }] },
      }),
    },
    { item: item({ ...pending, question: { ...release, detail: { ...given, rows: [] } } }) },
    { item: item({ ...pending, question: { ...release, boundTarget: '' } }) },
    { item: item({ ...pending, question: { ...extension, detail: given } }) },
    { item: item({ ...pending, question: { ...asking, detail: { state: 'unavailable' } } }) },
    { item: item({ ...pending, question: { ...release, detail: { state: 'shown' } } }) },
    {
      item: item({
        ...pending,
        question: { ...release, origin: { ...release.origin, program: false } },
      }),
    },
    {
      item: item({
        ...pending,
        question: { ...release, detail: { state: 'given', rows: [{ label: 'l', value: [] }] } },
      }),
    },
    { item: item({ ...pending, question: { ...form, fields: [] } }) },
    {
      item: item({ ...pending, question: { ...form, fields: [formField('a', { kind: 'date' })] } }),
    },
    {
      item: item({
        ...pending,
        question: { ...form, fields: [formField('a', { secret: 'yes' })] },
      }),
    },
    {
      item: item({ ...pending, question: { ...form, destination: { kind: 'file', origin: 'x' } } }),
    },
    { item: item({ ...pending, question: { ...form, remember: undefined } }) },
    { item: item({ ...pending, question: { ...asking, fields: form.fields } }) },
    {
      item: item({
        ...decided,
        question: form,
        decision: {
          ...decision,
          reply: {
            ...formReply,
            fields: [{ name: 'g', value: { kind: 'secret', text: 'hunter2' } }],
          },
        },
      }),
    },
  ],
  'submit-reply': [
    { kind: 'decided', decisionRef, revision: '4', delivery: 'superseded' },
    { kind: 'already-decided' },
    { kind: 'invalidated' },
  ],
  'query-submit-reply': [{ kind: 'decided', decisionRef, delivery: 'pending' }],
  'submit-form': [{ kind: 'decided', decisionRef, revision: '4', delivery: 'superseded' }],
  'query-submit-form': [{ kind: 'decided', decisionRef, delivery: 'pending' }],
}

const names = Object.keys(operations) as Name[]
const cases = (samples: Readonly<Record<Name, readonly object[]>>) =>
  names.flatMap(name => samples[name].map(sample => [name, sample] as const))

describe('request bodies', () => {
  it.each(cases(validBodies))(
    '%s: a valid body reads and writes back as it was',
    (name, sample) => {
      expectRoundTrip(operations[name].body, sample)
    },
  )

  it.each(cases(invalidBodies))('%s: an invalid body is rejected', (name, sample) => {
    expect(readSample(operations[name].body, sample).ok).toBe(false)
  })
})

describe('outcome bodies', () => {
  it.each(cases(successBodies))(
    '%s: a succeeded body reads and writes back as it was',
    (name, sample) => {
      expectRoundTrip(operations[name].outcomes.succeeded, sample)
    },
  )

  it.each(cases(invalidSuccess))('%s: an invalid succeeded body is rejected', (name, sample) => {
    expect(readSample(operations[name].outcomes.succeeded, sample).ok).toBe(false)
  })

  it.each(names.filter(name => 'limited' in operations[name].outcomes))(
    '%s: limited carries resource and limit',
    name => {
      const codec = (
        operations[name].outcomes as { limited: Parameters<typeof expectRoundTrip>[0] }
      ).limited
      expectRoundTrip(codec, { resource: 'pool-items', limit: 7 })
      expect(readSample(codec, { resource: 'pool-items', limit: 0 }).ok).toBe(false)
      expect(readSample(codec, { resource: 'pool-items' }).ok).toBe(false)
    },
  )

  it('a form that is refused as invalid says why in one word', () => {
    const codec = operations['submit-form'].outcomes.invalid
    expectRoundTrip(codec, { reason: 'missing-required' })
    expect(readSample(codec, {}).ok).toBe(false)
    expect(readSample(codec, { reason: 'missing-required', field: 'password' }).ok).toBe(false)
  })

  it('a reply that is refused as invalid says why from revision 2 on, and may leave it out', () => {
    const codec = operations['submit-reply'].outcomes.invalid
    expectRoundTrip(codec, { reason: 'unknown-option' })
    expectRoundTrip(codec, {})
    expect(revisionOf(humanInterventionProtocol)).toBe(4)
    expect(writeSample(codec, { reason: 'unknown-option' }, 1)).toEqual({})
  })

  it('that a card may be answered outside, and where a decision came from, are told from revision 4 on', () => {
    const codec = operations['read-card'].outcomes.succeeded
    const question = { ...release, answerableOutside: true }
    const now = {
      item: item({ ...decided, question, decision: { ...decided.decision, from: OUTSIDE } }),
    }
    expectRoundTrip(codec, now)
    expect(writeSample(codec, now, 3)).toEqual({ item: item({ ...decided, question: release }) })
    for (const answerableOutside of [false, 'yes'])
      expect(
        readSample(codec, {
          item: item({ ...pending, question: { ...release, answerableOutside } }),
        }).ok,
      ).toBe(false)
  })

  it('every other outcome with a codec has an empty body', () => {
    for (const name of names)
      for (const [outcome, codec] of Object.entries(operations[name].outcomes)) {
        if (outcome === 'succeeded' || outcome === 'limited' || codec === true) continue
        if ((name === 'submit-form' || name === 'submit-reply') && outcome === 'invalid') continue
        expect(expectRoundTrip(codec, {})).toEqual({})
        expect(readSample(codec, { reason: 'x' }).ok).toBe(false)
      }
  })
})
