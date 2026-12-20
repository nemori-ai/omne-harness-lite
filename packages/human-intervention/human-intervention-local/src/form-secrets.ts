import {
  FormSecretRefSchema,
  SubmitFormSchema,
  decideReply,
  planForm,
  type Card,
  type CardRef,
  type CommandResult,
  type FormSecretKeeper,
  type FormSecretKey,
  type FormSecretRef,
  type FormSecretRefusal,
  type FormSecretSweep,
  type FormSecretValue,
  type FormSecrets,
  type HumanInterventionCommands,
  type HumanInterventionQueries,
  type OperationRef,
  type Origin,
  type SecretDestination,
  type SubmitReply,
} from '@omne-harness/human-intervention'
import type { HitlOriginStanding } from './application.ts'

export type FormSecretsOptions<Access> = Readonly<{
  cards: Pick<HumanInterventionCommands<Access>, 'submitReply'> &
    Pick<HumanInterventionQueries<Access>, 'getCard'>
  keeper: FormSecretKeeper
  /** Whether the work a card belongs to still goes on: the Run that raised it, or the call when it outlives its Run. */
  work: HitlOriginStanding
}>

const sameOperation = (left: OperationRef, right: OperationRef): boolean =>
  left.tenantRef === right.tenantRef &&
  left.actorRef === right.actorRef &&
  left.operationId === right.operationId

const goesTo = (card: Card, destination: SecretDestination): boolean =>
  card.question.kind === 'form' &&
  card.question.destination?.kind === destination.kind &&
  card.question.destination.origin === destination.origin

function chosenKey(card: Card, ref: FormSecretRef): FormSecretKey | FormSecretRefusal {
  if (card.kind !== 'decided') return 'undecided'
  const { reply, ref: decision } = card.decision
  if (decision.submission.operationId !== ref.submission) return 'other-submission'
  const secret =
    reply.kind === 'form' &&
    reply.fields.some(entry => entry.name === ref.field && entry.value.kind === 'secret')
  return secret
    ? { card: card.ref, field: ref.field, submission: decision.submission }
    : 'not-secret'
}

// The two stores share no transaction, so the order is fixed: the values go to the custody under the identity of the
// submission, then the decision is committed under the same identity. Values are removed by the sweep alone.
export function createFormSecrets<Access>({
  cards,
  keeper,
  work,
}: FormSecretsOptions<Access>): FormSecrets<Access> {
  const cardOf = (access: Access, cardRef: CardRef) =>
    cards.getCard(access, { protocol: 'hitl/1', cardRef })
  const going = (origin: Origin) => work(origin).catch(() => 'unknown' as const)

  // A write whose outcome is not known is asked once more before anything is committed on it.
  async function put(key: FormSecretKey, text: string) {
    const first = await keeper.put(key, text)
    return first === 'unconfirmed' ? keeper.put(key, text) : first
  }
  async function keep(
    card: CardRef,
    submission: OperationRef,
    secrets: readonly FormSecretValue[],
  ) {
    for (const { field, text } of secrets) {
      const written = await put({ card, field, submission }, text)
      if (written !== 'written') return written
    }
    return 'written'
  }

  // What cannot be read or asked stays: a value is removed on knowledge, never on a failed read.
  async function live(access: Access, key: FormSecretKey): Promise<boolean> {
    const found = await cardOf(access, key.card)
    if (found.kind !== 'found') return true
    const { card, origin } = found.item
    if (card.kind === 'pending') return true
    if (card.kind !== 'decided' || !sameOperation(card.decision.ref.submission, key.submission))
      return false
    return (await going(origin)) !== 'ended'
  }
  async function sweep(access: Access): Promise<FormSecretSweep> {
    const keys = await keeper.held()
    if (keys === 'unavailable') return { kind: 'unavailable', reason: 'secret-custody' }
    let removed = 0
    for (const key of keys)
      if (!(await live(access, key)) && (await keeper.remove(key)) !== 'unconfirmed') removed += 1
    return { kind: 'swept', removed, kept: keys.length - removed }
  }

  return {
    async submitForm(access, input) {
      const operationRef = input.operation
      const parsed = SubmitFormSchema.safeParse(input)
      if (!parsed.success) return { kind: 'invalid-input', reason: 'command', operationRef }
      const { protocol, operation, cardRef, expectedRevision, ...submission } = parsed.data
      const found = await cardOf(access, cardRef)
      if (found.kind !== 'found') return { ...found, operationRef }
      const { card } = found.item
      const plan = planForm(card.question, submission)
      if (plan.kind !== 'planned') return { ...plan, operationRef }
      const reply: SubmitReply = {
        protocol,
        operation,
        cardRef,
        expectedRevision,
        reply: plan.reply,
      }
      // Values are written only for a submission the card can still take. Any other gets its answer from the cards.
      const open = decideReply({ card, command: reply, wait: 'live' }).kind === 'ready'
      if (!open || plan.secrets.length === 0) return cards.submitReply(access, reply)
      const kept = await keep(card.ref, operation, plan.secrets)
      const result: CommandResult<'submitReply'> =
        kept === 'written'
          ? await cards.submitReply(access, reply)
          : kept === 'unconfirmed'
            ? { kind: 'unknown', operationRef }
            : { kind: 'unavailable', reason: 'secret-custody', operationRef }
      if (
        result.kind === 'denied' ||
        result.kind === 'conflict' ||
        result.kind === 'invalid-input' ||
        result.kind === 'limited' ||
        result.kind === 'unavailable'
      ) {
        for (const { field } of plan.secrets)
          await keeper.remove({ card: card.ref, field, submission: operation })
      }
      await sweep(access)
      return result
    },
    async takeFormSecret(access, request) {
      const ref = FormSecretRefSchema.safeParse(request.ref)
      if (!ref.success) return { kind: 'invalid-input', reason: 'reference' }
      const found = await cardOf(access, ref.data.card)
      if (found.kind !== 'found') return found
      const { card, origin } = found.item
      const key = chosenKey(card, ref.data)
      if (typeof key === 'string') return { kind: 'refused', reason: key }
      if (!goesTo(card, request.destination))
        return { kind: 'refused', reason: 'other-destination' }
      if (origin.sessionRef !== request.sessionRef)
        return { kind: 'refused', reason: 'other-session' }
      const standing = await going(origin)
      if (standing === 'unknown') return { kind: 'unavailable', reason: 'work-standing-unknown' }
      if (standing === 'ended') {
        await sweep(access)
        return { kind: 'refused', reason: 'work-ended' }
      }
      const taken = await keeper.take(key)
      if (taken === 'absent') return { kind: 'unavailable', reason: 'secret-absent' }
      return taken === 'unavailable' ? { kind: 'unavailable', reason: 'secret-custody' } : taken
    },
    sweepFormSecrets: sweep,
  }
}
