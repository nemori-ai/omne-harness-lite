// Form cards with secret fields on the real application, with a custody held in memory and a work that the test
// ends: what the examples and the model-judged runs of the form secrets share.
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect } from 'vitest'
import {
  CardSchema,
  GetCardSchema,
  GetRequestSchema,
  InvalidateWaitSchema,
  ListPoolSchema,
  QuestionSchema,
  RegisterRequestSchema,
  SubmitFormSchema,
  type FormSecretKeeper,
  type FormSecretKey,
  type HumanInterventionCommands,
  type Origin,
  type SecretDestination,
} from '@omne-harness/human-intervention'
import {
  IndependentCommandSchema,
  createFormSecrets,
  createIndependentHitlApplication,
  independentControlCommands,
} from '@omne-harness/human-intervention-local'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { operationKey } from '../src/encoding.ts'
import { openIdentityWorld } from './identity-world.ts'

export type Op = 'a' | 'b'
export type PutFault = 'none' | 'lost-after-writing' | 'lost' | 'refused'
export type CommitFault = 'none' | 'down-before' | 'down-after'
export type Attempt = Readonly<{
  op: Op
  puts?: readonly PutFault[]
  commit?: CommitFault
  /** The optional second secret field, when the person fills it. */
  pin?: string
  /** Leaves the password empty. */
  bare?: boolean
  /** Sends the secret fields as if the person had unticked their encryption. */
  unmarked?: boolean
}>
/** Where the custody of a scene puts a key. Dropping the submission from it is the negative control. */
export type Place = (key: FormSecretKey) => string
type Turn = <A extends unknown[], R>(f: (...args: A) => Promise<R>) => (...args: A) => Promise<R>
type Access = ActingForTenantPrincipal

export const SESSION = 'session-1'
export const byWholeKey: Place = key => JSON.stringify([key.card, key.field, key.submission])
export const byCardAndField: Place = key => JSON.stringify([key.card, key.field])
const secretField = (name: string) => ({
  name,
  label: name,
  description: '',
  kind: 'text',
  values: [],
  required: false,
  secret: true,
})
const SITE = { kind: 'browser-origin', origin: 'https://example.com' } as const
const FORM = QuestionSchema.parse({
  kind: 'form',
  cardId: 'answer',
  title: 'Sign in to example.com',
  description: 'Fill in the account.',
  declineConsequence: 'No sign-in this time.',
  fields: [
    { ...secretField('username'), required: true, secret: false },
    secretField('password'),
    secretField('pin'),
  ],
  destination: SITE,
  remember: false,
  options: [],
})

/** Opens one world and one application for the file that calls it, and gives scenes on them. */
export function useForms() {
  let w: Awaited<ReturnType<typeof openIdentityWorld>>
  let app: ReturnType<typeof createIndependentHitlApplication>
  // The work each form belongs to, by its origin: whether it goes on, and whether its owner answers.
  const works = new Map<string, { ended: boolean; answers: boolean }>()
  let forms = 0
  const standingOf = (origin: Origin) => {
    const work = works.get(origin.originRef)
    if (work === undefined || !work.answers) return 'unknown'
    return work.ended ? 'ended' : 'in-progress'
  }

  beforeAll(async () => {
    w = await openIdentityWorld()
    app = createIndependentHitlApplication({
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
      standing: origin => Promise.resolve(standingOf(origin)),
      clock: { now: () => '2026-12-14T08:30:00.000Z' },
    })
  })
  afterAll(async () => {
    await app.close()
    await w.close()
    // No table of human intervention ever held a value of a secret field. The plain field of the same forms is there,
    // so the search can see what the tables hold.
    const stored = join(w.world.root, 'domains')
    const files = readdirSync(stored).map(file => readFileSync(join(stored, file)))
    expect(files.some(bytes => bytes.includes('user-a'))).toBe(true)
    expect(files.some(bytes => bytes.includes('secret-of-'))).toBe(false)
  })

  async function registerForm() {
    const n = (forms += 1)
    const wait = {
      owner: 'independent',
      waitId: `form-${n}`,
      incarnation: 'one',
      destination: w.destination,
    }
    const work = { ended: false, answers: true }
    works.set(`work-${n}`, work)
    const request = RegisterRequestSchema.parse({
      protocol: 'hitl/1',
      operation: w.operation(`register-${n}`),
      preparationRef: `prepared-${n}`,
      origin: {
        kind: 'agent-extension',
        originRef: `work-${n}`,
        wait,
        positionRef: `step-${n}`,
        adoptionRef: 'v1',
        sessionRef: SESSION,
        runRef: `run-${n}`,
      },
      questions: [FORM],
      displayContext: 'A form with secret fields',
    })
    const actor = w.operation('any').actorRef
    const prepare = w.operation(`prepare-${n}`)
    const prepared = await w.world.storage.commit({
      identity: {
        ...w.world.combination,
        operation: 'hitl.command',
        protocolVersion: '2',
        operationKey: operationKey(prepare),
      },
      combinationVersion: w.world.combination.combinationVersion,
      manifestDigest: w.world.combination.manifestDigest,
      commands: independentControlCommands(
        IndependentCommandSchema.parse({
          kind: 'prepare',
          operation: prepare,
          preparation: {
            registration: request,
            readers: [actor],
            responders: [actor],
            compatibleImplementations: ['v1'],
          },
        }),
      ),
    })
    if (prepared.kind !== 'committed') throw new Error(JSON.stringify(prepared))
    const registered = await app.registerRequest(w.principal, request)
    if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
    const [card] = registered.cards
    if (card === undefined) throw new Error('the form has no card')
    return { n, wait, work, card, revision: registered.revision }
  }

  /** One form card, its custody and its work. `turn` lets a scheduler decide when a custody write or a commit runs. */
  return async function scene(place: Place = byWholeKey, turn: Turn = f => f) {
    const form = await registerForm()
    const operationOf = (op: Op) => w.operation(`${op}-${form.n}`)
    const secretOf = (op: Op) => `secret-of-${op}-${form.n}`
    const keyOf = (op: Op, field = 'password'): FormSecretKey => ({
      card: form.card,
      field,
      submission: operationOf(op),
    })
    const held = new Map<string, Readonly<{ key: FormSecretKey; text: string }>>()
    const putFaults = new Map<string, PutFault[]>()
    const commitFaults = new Map<string, CommitFault>()
    /** Set by an example: the custody or the card read answers this instead of what it has. */
    const broken: {
      take?: 'absent' | 'unavailable'
      remove?: 'unconfirmed'
      held?: 'unavailable'
      cards?: boolean
      /** The decided card is read as decided by this actor, under the same operation id. */
      decidedBy?: string
      /** Asking whether the work goes on throws. */
      work?: boolean
    } = {}
    let custodyCalls = 0
    const keeper: FormSecretKeeper = {
      put: turn(async (key, text) => {
        custodyCalls += 1
        const fault = putFaults.get(key.submission.operationId)?.shift() ?? 'none'
        if (fault === 'refused') return 'not-written'
        if (fault !== 'lost') held.set(place(key), { key, text })
        return fault === 'none' ? 'written' : 'unconfirmed'
      }),
      take: async key => {
        custodyCalls += 1
        const found = held.get(place(key))
        if (broken.take !== undefined) return broken.take
        return found === undefined ? 'absent' : { kind: 'secret', text: found.text }
      },
      remove: async key => {
        custodyCalls += 1
        return broken.remove ?? (held.delete(place(key)) ? 'removed' : 'absent')
      },
      held: async () => {
        custodyCalls += 1
        return broken.held ?? [...held.values()].map(entry => entry.key)
      },
    }
    const getCard: typeof app.getCard = async (access, query) => {
      if (broken.cards) return { kind: 'denied', reason: 'fixture' }
      const read = await app.getCard(access, query)
      if (
        broken.decidedBy === undefined ||
        read.kind !== 'found' ||
        read.item.card.kind !== 'decided'
      )
        return read
      const { card } = read.item
      const ref = card.decision.ref
      const submission = { ...ref.submission, actorRef: broken.decidedBy }
      const other = CardSchema.parse({
        ...card,
        decision: { ...card.decision, ref: { ...ref, submission } },
      })
      return { ...read, item: { ...read.item, card: other } }
    }
    // The server falls before the commit, or after it and before the answer: either way the caller knows nothing.
    const submitReply: HumanInterventionCommands<Access>['submitReply'] = turn(
      async (access, command) => {
        const fault = commitFaults.get(command.operation.operationId) ?? 'none'
        commitFaults.delete(command.operation.operationId)
        const unknown = { kind: 'unknown', operationRef: command.operation } as const
        if (fault === 'down-before') return unknown
        const result = await app.submitReply(access, command)
        return fault === 'down-after' ? unknown : result
      },
    )
    const secrets = createFormSecrets<Access>({
      cards: { getCard, submitReply },
      keeper,
      work: origin =>
        broken.work
          ? Promise.reject(new Error('the owner of the work broke'))
          : Promise.resolve(standingOf(origin)),
    })
    const taken: string[] = []
    const card = async () => {
      const read = await app.getCard(
        w.principal,
        GetCardSchema.parse({ protocol: 'hitl/1', cardRef: form.card }),
      )
      if (read.kind !== 'found') throw new Error(JSON.stringify(read))
      const request = await app.getRequest(
        w.principal,
        GetRequestSchema.parse({ protocol: 'hitl/1', requestRef: form.card.request }),
      )
      const pool = await app.listPool(
        w.principal,
        ListPoolSchema.parse({
          protocol: 'hitl/1',
          tenantRef: form.card.request.tenantRef,
          locationRef: 'local',
          filter: { states: ['pending', 'decided', 'invalidated'] },
          limit: 100,
        }),
      )
      expect([request.kind, pool.kind]).toEqual(['found', 'page'])
      expect(JSON.stringify([read, request, pool])).not.toContain('secret-of-')
      return read.item.card
    }
    return {
      card,
      broken,
      /** How many times the custody was asked anything. */
      custodyCalls: () => custodyCalls,
      secretOf,
      /** The value the custody holds for a submission's field, wherever this scene's custody put it. */
      valueAt: (op: Op, field?: string) => held.get(place(keyOf(op, field)))?.text,
      heldKeys: () => [...held.values()].map(entry => entry.key),
      submit({ op, puts = [], commit = 'none', pin, bare = false, unmarked = false }: Attempt) {
        const operation = operationOf(op)
        putFaults.set(operation.operationId, [...puts])
        commitFaults.set(operation.operationId, commit)
        const filled = [
          ...(bare ? [] : [['password', secretOf(op)] as const]),
          ...(pin === undefined ? [] : [['pin', pin] as const]),
        ]
        return secrets.submitForm(
          w.principal,
          SubmitFormSchema.parse({
            protocol: 'hitl/1',
            operation,
            cardRef: form.card,
            expectedRevision: form.revision,
            fields: [
              { name: 'username', value: { kind: 'text', text: `user-${op}` } },
              ...filled.map(([name, text]) => ({ name, value: { kind: 'text', text } })),
            ],
            secretFields: unmarked ? [] : ['password', 'pin'],
            remember: false,
          }),
        )
      },
      async take(
        op: Op,
        field = 'password',
        sessionRef = SESSION,
        destination: SecretDestination = SITE,
      ) {
        const answer = await secrets.takeFormSecret(w.principal, {
          ref: { card: form.card, field, submission: operationOf(op).operationId },
          sessionRef,
          destination,
        })
        if (answer.kind === 'secret') taken.push(answer.text)
        return answer
      },
      sweep: () => secrets.sweepFormSecrets(w.principal),
      /** Whether the owner of the work answers when asked if it still goes on. */
      standing(answers: boolean) {
        form.work.answers = answers
      },
      /** The work is over; a card still pending is void. */
      async end() {
        form.work.ended = true
        await app.invalidateWait(
          w.principal,
          InvalidateWaitSchema.parse({
            protocol: 'hitl/1',
            operation: w.operation(`end-${form.n}`),
            waitRef: form.wait,
            terminalEvidenceRef: `ended-${form.n}`,
            reason: 'origin-terminal',
          }),
        )
      },
      /** Maps the two stores back to the model's state and checks its two safety properties. Answers who was chosen. */
      async check(): Promise<Op | undefined> {
        const now = await card()
        const chosen =
          now.kind === 'decided'
            ? (['a', 'b'] as const).find(
                op => operationOf(op).operationId === now.decision.ref.submission.operationId,
              )
            : undefined
        const chosenValue = chosen === undefined ? undefined : secretOf(chosen)
        expect(
          taken.filter(text => text !== chosenValue),
          'UsedIsChosen',
        ).toEqual([])
        if (chosen !== undefined && !form.work.ended)
          expect(held.get(place(keyOf(chosen)))?.text, 'DecidedHasValue').toBe(chosenValue)
        return chosen
      },
    }
  }
}
