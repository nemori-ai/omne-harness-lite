import type { SendAnswer, SendEvent } from '@omne-harness/im-contract'
import type { Used, UsedAccounts } from './accounts.ts'
import type { Deps } from './deps.ts'
import type { Fates } from './fates.ts'
import type { Hearing } from './hearing.ts'
import type { Sending } from './records.ts'
import { later, type Register } from './register.ts'

/** What is asked of the platform about one message: to take it, once, and whether it has it. */
export function createAsking(
  deps: Deps,
  register: Register,
  accounts: UsedAccounts,
  { stops }: Pick<Hearing, 'stops'>,
  moved: Fates,
) {
  const { store, clock, limits } = deps

  const eventOf = (answer: SendAnswer): SendEvent => ({ kind: 'answered', answer })
  const lookAt = (looks: number): string => later(clock.now(), limits.lookMs * 2 ** looks)

  /** What is written with an answer of the platform. */
  function moreOf(answer: SendAnswer): Partial<Sending> {
    if (answer.kind === 'sent') {
      const { id, place, topic } = answer
      return { landed: { id, place, topic } }
    }
    if (answer.kind === 'refused') return { why: answer.reason }
    if (answer.kind === 'too-soon') return { due: later(clock.now(), answer.afterMs) }
    return { due: lookAt(0) }
  }

  async function gives(tenant: string, sending: Sending, { provider, access }: Used) {
    let answer: SendAnswer
    try {
      await deps.mayLeave()
      const { mark: id, text, to } = sending
      answer = await provider
        .send({ ...access, id, text, to })
        .catch(() => ({ kind: 'unknown', reason: 'failed' }) as const)
    } catch {
      answer = { kind: 'refused', reason: 'nothing may leave now', gone: false }
    }
    const next = await moved(tenant, sending.id, eventOf(answer), moreOf(answer))
    if (answer.kind === 'refused' && answer.gone)
      await stops(tenant, sending.exchange, 'removed').catch(() => {})
    return next?.sending ?? null
  }

  async function looks(tenant: string, sending: Sending): Promise<Sending | null> {
    const used = await accounts.of(tenant, sending.account)
    const note = await store.account(tenant, sending.account)
    const looked = sending.looks + 1
    const { mark: id, text, to, at: since } = sending
    const byText = note.kind === 'read' && note.value.marks === false
    const answer =
      used.kind === 'done'
        ? await used.value.provider
            .find({ ...used.value.access, id, text, to, since, byText })
            .catch(() => ({ kind: 'not-there' }) as const)
        : ({ kind: 'not-there' } as const)
    const next = await moved(
      tenant,
      sending.id,
      { kind: 'found', answer, looksLeft: limits.looks - looked },
      {
        looks: looked,
        due: lookAt(looked),
        ...(answer.kind === 'found'
          ? { landed: { id: answer.id, place: answer.place, topic: answer.topic } }
          : {}),
      },
    )
    return next?.sending ?? null
  }

  /** Whether a number we give a message comes back when it is read, tried once with the first that went. */
  async function triesMarks(tenant: string, sending: Sending, { provider, access }: Used) {
    const note = await store.account(tenant, sending.account)
    if (note.kind !== 'read' || note.value.marks !== null) return
    const { mark: id, text, at: since, landed } = sending
    const to = { ...sending.to, topic: landed?.topic ?? sending.to.topic }
    const reads = async (byText: boolean): Promise<boolean> => {
      const found = await provider.find({ ...access, id, text, to, since, byText })
      return found.kind === 'found' && found.id === landed?.id
    }
    const marks = provider.about.carriesId && (await reads(false))
    // It is said not to come back only where the message itself was read.
    if (!marks && provider.about.carriesId && !(await reads(true))) return
    await register.write(tenant, { account: { id: sending.account, note: { marks } } })
  }

  return { gives, looks, triesMarks, lookAt }
}
export type Asking = ReturnType<typeof createAsking>
