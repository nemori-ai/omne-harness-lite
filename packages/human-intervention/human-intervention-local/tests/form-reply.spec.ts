import { randomBytes } from 'node:crypto'
import { afterEach, expect, it } from 'vitest'
import {
  GetCardSchema,
  GetOperationSchema,
  ListDeliveriesSchema,
  QuestionSchema,
  SubmitReplySchema,
} from '@omne-harness/human-intervention'
import {
  createIndependentHitlApplication,
  hitlCommandBinding,
} from '@omne-harness/human-intervention-local'
import { openIdentityWorld } from './identity-world.ts'

const worlds: Awaited<ReturnType<typeof openIdentityWorld>>[] = []
const applications: ReturnType<typeof createIndependentHitlApplication>[] = []
afterEach(async () => {
  for (const app of applications.splice(0)) await app.close()
  for (const world of worlds.splice(0)) await world.close()
})

const FORM = QuestionSchema.parse({
  kind: 'form',
  cardId: 'answer',
  title: 'Sign in to example.com',
  description: 'Fill in the account.',
  declineConsequence: 'No sign-in this time.',
  fields: [
    {
      name: 'username',
      label: 'User',
      description: '',
      kind: 'text',
      values: [],
      required: true,
      secret: false,
    },
    {
      name: 'password',
      label: 'Password',
      description: '',
      kind: 'text',
      values: [],
      required: true,
      secret: true,
    },
    {
      name: 'topics',
      label: 'Topics',
      description: '',
      kind: 'choices',
      values: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      required: false,
      secret: false,
    },
  ],
  destination: { kind: 'browser-origin', origin: 'https://example.com' },
  remember: false,
  options: [{ id: 'skip', label: 'Not now', description: 'Go on without signing in.' }],
})

const FORM_REPLY = {
  kind: 'form',
  fields: [
    { name: 'username', value: { kind: 'text', text: 'zhangsan' } },
    { name: 'password', value: { kind: 'secret' } },
    { name: 'topics', value: { kind: 'choices', ids: ['b', 'a'] } },
  ],
  secretFields: ['password'],
  remember: false,
} as const

async function open() {
  const w = await openIdentityWorld({
    transformRegistration: request => ({ ...request, questions: [FORM] }),
  })
  worlds.push(w)
  const app = createIndependentHitlApplication({
    ...w.terminalOptions,
    storage: w.world.storage,
    destination: w.destination,
    required: [],
    locationRef: 'local',
    cursorKey: randomBytes(32),
    identity: {
      verifier: w.authority.verifier,
      standing: w.identity.standing,
      reservations: w.identity.reservations,
    },
    guards: () => [],
    clock: { now: () => '2026-12-14T08:30:00.000Z' },
  })
  applications.push(app)
  const registered = await app.registerRequest(w.principal, w.request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  const submit = (operationId: string, reply: unknown) =>
    SubmitReplySchema.parse({
      protocol: 'hitl/1',
      operation: w.operation(operationId),
      cardRef: registered.cards[0],
      expectedRevision: registered.revision,
      reply,
    })
  return { ...w, app, registered, submit }
}

it('keeps a form reply as the decision of a form card and hands the same reply to the wait', async () => {
  const w = await open()
  const reply = w.submit('reply', FORM_REPLY)
  const decided = await w.app.submitReply(w.principal, reply)
  if (decided.kind !== 'decided') throw new Error(JSON.stringify(decided))

  const read = await w.app.getCard(
    w.principal,
    GetCardSchema.parse({ protocol: 'hitl/1', cardRef: w.registered.cards[0] }),
  )
  expect(read).toMatchObject({
    kind: 'found',
    item: { card: { kind: 'decided', decision: { ref: decided.decisionRef, reply: FORM_REPLY } } },
  })
  expect(
    await w.app.listDeliveries(
      w.principal,
      ListDeliveriesSchema.parse({ protocol: 'hitl/1', destination: w.destination, limit: 10 }),
    ),
  ).toMatchObject({
    kind: 'page',
    items: [{ decision: { ref: decided.decisionRef, reply: FORM_REPLY } }],
  })
  expect(
    await w.app.getOperation(
      w.principal,
      GetOperationSchema.parse({ protocol: 'hitl/1', ...hitlCommandBinding('submitReply', reply) }),
    ),
  ).toMatchObject({ kind: 'committed', method: 'submitReply', result: decided })

  expect(await w.app.submitReply(w.principal, reply)).toEqual(decided)
  expect(await w.app.submitReply(w.principal, w.submit('late', FORM_REPLY))).toMatchObject({
    kind: 'already-decided',
    decision: { ref: decided.decisionRef, reply: FORM_REPLY },
  })
})

it('refuses a form reply the card does not allow, and the card stays open for the next one', async () => {
  const w = await open()
  const dropped = { ...FORM_REPLY, secretFields: [] }
  expect(await w.app.submitReply(w.principal, w.submit('dropped', dropped))).toMatchObject({
    kind: 'invalid-input',
    reason: 'secret-removed',
  })
  expect(await w.app.submitReply(w.principal, w.submit('reply', FORM_REPLY))).toMatchObject({
    kind: 'decided',
  })
})

it('still takes another way out and a decline on a form card', async () => {
  const w = await open()
  expect(
    await w.app.submitReply(w.principal, w.submit('skip', { kind: 'selection', optionId: 'skip' })),
  ).toMatchObject({ kind: 'decided' })
})
