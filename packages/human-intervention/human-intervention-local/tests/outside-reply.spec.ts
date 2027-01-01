import { randomBytes } from 'node:crypto'
import { afterEach, expect, it } from 'vitest'
import {
  GetCardSchema,
  ListDeliveriesSchema,
  RegisterRequestSchema,
  SubmitReplySchema,
} from '@omne-harness/human-intervention'
import {
  createIndependentHitlApplication,
  hitlCommandBinding,
} from '@omne-harness/human-intervention-local'
import { openIdentityWorld } from './identity-world.ts'

const closes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closes.splice(0).toReversed()) await close()
})
const FROM = { kind: 'outside', platform: 'slack/T1' } as const

/** Two cards somebody waits for: the first says that it may be answered outside, the second does not. */
async function open() {
  const w = await openIdentityWorld({
    cards: 2,
    transformRegistration: request =>
      RegisterRequestSchema.parse({
        ...request,
        questions: request.questions.map((question, at) =>
          at === 0 ? { ...question, answerableOutside: true } : question,
        ),
      }),
  })
  closes.push(() => w.close())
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
    clock: { now: () => '2027-01-01T00:00:00.000Z' },
  })
  closes.push(() => app.close())
  const registered = await app.registerRequest(w.principal, w.request)
  if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
  const reply = (card: number, id: string, from?: object) =>
    SubmitReplySchema.parse({
      protocol: 'hitl/1',
      operation: w.operation(id),
      cardRef: registered.cards[card],
      expectedRevision: '0',
      reply: { kind: 'selection', optionId: 'yes' },
      ...(from === undefined ? {} : { from }),
    })
  const read = async (card: number) => {
    const found = await app.getCard(
      w.principal,
      GetCardSchema.parse({ protocol: 'hitl/1', cardRef: registered.cards[card] }),
    )
    if (found.kind !== 'found') throw new Error(found.kind)
    return found.item.card
  }
  return { ...w, app, reply, read }
}

it('takes an answer from outside where the card says so, once, and keeps which platform it came from', async () => {
  const w = await open()
  expect((await w.read(0)).question).toMatchObject({ answerableOutside: true })
  const command = w.reply(0, 'from-a-phone', FROM)
  const decided = await w.app.submitReply(w.principal, command)
  expect(decided.kind).toBe('decided')
  // The press comes again, as platforms do; then the same card is answered in the application.
  expect(await w.app.submitReply(w.principal, command)).toEqual(decided)
  expect(await w.app.submitReply(w.principal, w.reply(0, 'at-the-desk'))).toMatchObject({
    kind: 'already-decided',
    decision: { from: FROM },
  })
  expect(await w.read(0)).toMatchObject({ kind: 'decided', decision: { from: FROM } })
  const delivered = await w.app.listDeliveries(
    w.principal,
    ListDeliveriesSchema.parse({ protocol: 'hitl/1', destination: w.destination, limit: 10 }),
  )
  expect(delivered).toMatchObject({ kind: 'page', items: [{ decision: { from: FROM } }] })
})

it('leaves a card that says nothing of it, which is then answered in the application as ever', async () => {
  const w = await open()
  expect(await w.app.submitReply(w.principal, w.reply(1, 'from-a-phone', FROM))).toMatchObject({
    kind: 'denied',
    reason: 'not-answerable-outside',
  })
  expect((await w.read(1)).kind).toBe('pending')
  expect(await w.app.submitReply(w.principal, w.reply(1, 'at-the-desk'))).toMatchObject({
    kind: 'decided',
  })
  const card = await w.read(1)
  expect(card.question).not.toHaveProperty('answerableOutside')
  expect(card.kind === 'decided' && 'from' in card.decision).toBe(false)
})

it('answers the one in the application first, and one from outside after it gets that decision', async () => {
  const w = await open()
  const decided = await w.app.submitReply(w.principal, w.reply(0, 'at-the-desk'))
  expect(decided.kind).toBe('decided')
  const late = await w.app.submitReply(w.principal, w.reply(0, 'from-a-phone', FROM))
  expect(late.kind === 'already-decided' && 'from' in late.decision).toBe(false)
})

it('is another operation with where it came from, so a repeat has to name the same place', async () => {
  const w = await open()
  const command = w.reply(0, 'r', FROM)
  const digests = [
    command,
    w.reply(0, 'r'),
    w.reply(0, 'r', { ...FROM, platform: 'slack/T2' }),
  ].map(each => hitlCommandBinding('submitReply', each).inputDigest)
  expect(new Set(digests).size).toBe(3)
  expect((await w.app.submitReply(w.principal, command)).kind).toBe('decided')
  expect((await w.app.submitReply(w.principal, w.reply(0, 'r'))).kind).toBe('conflict')
})
