import { expect, it } from 'vitest'
import { OperationRefSchema } from '@omne-harness/human-intervention'
import { createFormSecrets } from '@omne-harness/human-intervention-local'
import { useForms } from './form-scene.ts'

const scene = useForms()

it('keeps the value in the custody under the submission, and the decision carries a mark and no value', async () => {
  const s = await scene()
  expect(await s.submit({ op: 'a' })).toMatchObject({ kind: 'decided' })
  expect(s.valueAt('a')).toBe(s.secretOf('a'))
  expect(await s.card()).toMatchObject({
    kind: 'decided',
    decision: {
      reply: {
        kind: 'form',
        fields: [
          { name: 'username', value: { kind: 'text', text: 'user-a' } },
          { name: 'password', value: { kind: 'secret' } },
        ],
      },
    },
  })
  expect(await s.take('a')).toEqual({ kind: 'secret', text: s.secretOf('a') })
})

it('gives a value only by the reference of the submission that was decided, to a consumer of the same session', async () => {
  const s = await scene()
  expect(await s.take('a')).toEqual({ kind: 'refused', reason: 'undecided' })
  await s.submit({ op: 'a' })
  expect(await s.submit({ op: 'b' })).toMatchObject({ kind: 'already-decided' })
  expect(s.valueAt('b')).toBeUndefined()
  expect(await s.take('b')).toEqual({ kind: 'refused', reason: 'other-submission' })
  expect(await s.take('a', 'username')).toEqual({ kind: 'refused', reason: 'not-secret' })
  expect(await s.take('a', 'pin')).toEqual({ kind: 'refused', reason: 'not-secret' })
  expect(await s.take('a', 'password', 'session-2')).toEqual({
    kind: 'refused',
    reason: 'other-session',
  })
  expect(await s.take('a')).toEqual({ kind: 'secret', text: s.secretOf('a') })
})

it('gives a value only to a consumer that will put it where the card said it goes', async () => {
  const s = await scene()
  await s.submit({ op: 'a' })
  for (const origin of ['https://evil.example', 'https://example.com:8443', 'http://example.com'])
    expect(await s.take('a', 'password', undefined, { kind: 'browser-origin', origin })).toEqual({
      kind: 'refused',
      reason: 'other-destination',
    })
  expect(await s.take('a')).toEqual({ kind: 'secret', text: s.secretOf('a') })
})

it('refuses the value once the work has ended, and removes every value of that work', async () => {
  const s = await scene()
  await s.submit({ op: 'a', pin: 'secret-of-the-pin' })
  expect(s.heldKeys()).toHaveLength(2)
  await s.end()
  expect(await s.take('a')).toEqual({ kind: 'refused', reason: 'work-ended' })
  expect(s.heldKeys()).toEqual([])
})

it('answers unavailable and keeps the value while nobody can say whether the work goes on', async () => {
  const s = await scene()
  await s.submit({ op: 'a' })
  s.standing(false)
  expect(await s.take('a')).toEqual({ kind: 'unavailable', reason: 'work-standing-unknown' })
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 0, kept: 1 })
  s.standing(true)
  s.broken.work = true
  expect(await s.take('a')).toEqual({ kind: 'unavailable', reason: 'work-standing-unknown' })
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 0, kept: 1 })
  s.broken.work = false
  expect(await s.take('a')).toEqual({ kind: 'secret', text: s.secretOf('a') })
})

it('keeps the value of a submission while its card is pending, and removes it when the card is void', async () => {
  const s = await scene()
  expect(await s.submit({ op: 'a', commit: 'down-before' })).toMatchObject({ kind: 'unknown' })
  expect(await s.card()).toMatchObject({ kind: 'pending' })
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 0, kept: 1 })
  await s.end()
  expect(await s.card()).toMatchObject({ kind: 'invalidated' })
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 1, kept: 0 })
  expect(s.heldKeys()).toEqual([])
})

it('removes the value a submission wrote after another one was decided', async () => {
  const parked = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  // The second person's custody write waits until the first person's submission is decided.
  const s = await scene(undefined, f => async (...args) => {
    const [first] = args
    const late =
      typeof first === 'object' &&
      first !== null &&
      'submission' in first &&
      JSON.stringify(first.submission).includes('"b-')
    if (late) {
      parked.resolve()
      await released.promise
    }
    return f(...args)
  })
  const second = s.submit({ op: 'b' })
  await parked.promise
  expect(await s.submit({ op: 'a' })).toMatchObject({ kind: 'decided' })
  released.resolve()
  expect(await second).toMatchObject({ kind: 'already-decided' })
  expect(s.heldKeys()).toHaveLength(1)
  expect(s.valueAt('a')).toBe(s.secretOf('a'))
})

it('commits nothing when the custody does not write', async () => {
  const s = await scene()
  expect(await s.submit({ op: 'a', puts: ['refused'] })).toMatchObject({
    kind: 'unavailable',
    reason: 'secret-custody',
  })
  expect(await s.card()).toMatchObject({ kind: 'pending' })
  expect(s.heldKeys()).toEqual([])
})

it('asks a write it knows nothing of once more, and answers unknown with no decision when it still does not know', async () => {
  const once = await scene()
  expect(await once.submit({ op: 'a', puts: ['lost'] })).toMatchObject({ kind: 'decided' })
  expect(once.valueAt('a')).toBe(once.secretOf('a'))

  const twice = await scene()
  expect(await twice.submit({ op: 'a', puts: ['lost', 'lost'] })).toMatchObject({ kind: 'unknown' })
  expect(await twice.card()).toMatchObject({ kind: 'pending' })
  expect(twice.valueAt('a')).toBeUndefined()
  expect(await twice.submit({ op: 'a' })).toMatchObject({ kind: 'decided' })
  expect(twice.valueAt('a')).toBe(twice.secretOf('a'))
})

it('answers the decision it made to the submission that comes again after the server fell', async () => {
  const s = await scene()
  expect(await s.submit({ op: 'a', commit: 'down-after' })).toMatchObject({ kind: 'unknown' })
  const card = await s.card()
  if (card.kind !== 'decided') throw new Error('the decision did not stand')
  expect(await s.submit({ op: 'a' })).toMatchObject({
    kind: 'decided',
    decisionRef: card.decision.ref,
  })
  expect(s.valueAt('a')).toBe(s.secretOf('a'))
})

it('writes every secret field under its own key before the decision, and decides nothing when one is not written', async () => {
  const both = await scene()
  expect(await both.submit({ op: 'a', pin: 'secret-of-the-pin' })).toMatchObject({
    kind: 'decided',
  })
  expect(both.valueAt('a', 'pin')).toBe('secret-of-the-pin')
  expect(await both.take('a', 'pin')).toEqual({ kind: 'secret', text: 'secret-of-the-pin' })

  const half = await scene()
  expect(
    await half.submit({ op: 'a', pin: 'secret-of-the-pin', puts: ['none', 'refused'] }),
  ).toMatchObject({ kind: 'unavailable', reason: 'secret-custody' })
  expect(await half.card()).toMatchObject({ kind: 'pending' })
})

it('leaves the custody alone for a submission with no secret value and for one the card does not allow', async () => {
  const bare = await scene()
  expect(await bare.submit({ op: 'a', bare: true, puts: ['refused'] })).toMatchObject({
    kind: 'decided',
  })
  expect(bare.heldKeys()).toEqual([])
  expect(bare.custodyCalls()).toBe(0)

  const unmarked = await scene()
  expect(await unmarked.submit({ op: 'a', unmarked: true })).toMatchObject({
    kind: 'invalid-input',
    reason: 'secret-removed',
  })
  expect(unmarked.heldKeys()).toEqual([])
  expect(unmarked.custodyCalls()).toBe(0)
  expect(await unmarked.card()).toMatchObject({ kind: 'pending' })

  const closed = await scene()
  await closed.submit({ op: 'a' })
  const asked = closed.custodyCalls()
  expect(await closed.submit({ op: 'b' })).toMatchObject({ kind: 'already-decided' })
  expect(closed.custodyCalls()).toBe(asked)
})

it('tells two submissions apart by their whole identity, not by the operation id alone', async () => {
  const s = await scene()
  await s.submit({ op: 'a' })
  // Another actor's submission under the same operation id is the one that was decided.
  s.broken.decidedBy = 'someone-else'
  expect(await s.take('a')).toEqual({ kind: 'unavailable', reason: 'secret-absent' })
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 1, kept: 0 })
})

it('says what it could not read or reach, and removes nothing on a failed read', async () => {
  const s = await scene()
  await s.submit({ op: 'a' })
  s.broken.take = 'absent'
  expect(await s.take('a')).toEqual({ kind: 'unavailable', reason: 'secret-absent' })
  s.broken.take = 'unavailable'
  expect(await s.take('a')).toEqual({ kind: 'unavailable', reason: 'secret-custody' })
  await s.end()
  s.broken.cards = true
  expect(await s.take('a')).toEqual({ kind: 'denied', reason: 'fixture' })
  expect(await s.submit({ op: 'b' })).toMatchObject({ kind: 'denied', reason: 'fixture' })
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 0, kept: 1 })
  s.broken.cards = false
  s.broken.remove = 'unconfirmed'
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 0, kept: 1 })
  s.broken.held = 'unavailable'
  expect(await s.sweep()).toEqual({ kind: 'unavailable', reason: 'secret-custody' })
})

it('removes at the next sweep the value a removal left behind', async () => {
  const s = await scene()
  await s.submit({ op: 'a' })
  await s.end()
  s.broken.remove = 'unconfirmed'
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 0, kept: 1 })
  expect(s.valueAt('a')).toBe(s.secretOf('a'))
  delete s.broken.remove
  expect(await s.sweep()).toEqual({ kind: 'swept', removed: 1, kept: 0 })
  expect(s.heldKeys()).toEqual([])
})

it('answers invalid input to what is not a form submission or a reference, before any read', async () => {
  const unreached = () => {
    throw new Error('not reached')
  }
  const secrets = createFormSecrets<null>({
    cards: { getCard: unreached, submitReply: unreached },
    keeper: { put: unreached, take: unreached, remove: unreached, held: unreached },
    work: unreached,
  })
  const operation = OperationRefSchema.parse({ tenantRef: 't', actorRef: 'a', operationId: 'o' })
  expect(await secrets.submitForm(null, { operation } as never)).toEqual({
    kind: 'invalid-input',
    reason: 'command',
    operationRef: operation,
  })
  expect(
    await secrets.takeFormSecret(null, {
      ref: { field: 'password' } as never,
      sessionRef: 's',
      destination: { kind: 'browser-origin', origin: 'https://example.com' },
    }),
  ).toEqual({ kind: 'invalid-input', reason: 'reference' })
})
