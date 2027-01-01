import {
  isSettled,
  placeKey,
  sendStep,
  topicKey,
  type Exchange,
  type Landed,
  type SendEvent,
} from '@omne-harness/im-contract'
import type { WriteCommand } from './command.ts'
import type { Deps } from './deps.ts'
import type { Sending } from './records.ts'
import type { Register } from './register.ts'
import { owedOf } from './taking-down.ts'

export type Fated = Readonly<{ sending: Sending; act: 'give' | 'look' | 'tell' | null }>

/** Writes down what became of a message, by the one table, with everything that changes along with it. */
export function createFates({ store, clock }: Pick<Deps, 'store' | 'clock'>, register: Register) {
  function landedIn(
    now: Exchange,
    landed: Landed,
  ): Pick<WriteCommand, 'exchange' | 'keys' | 'ours'> {
    const place = now.place.id === '' ? { ...now.place, id: landed.place } : now.place
    const topic = now.topic ?? landed.topic
    const group = placeKey(now.account, place, now.with?.id ?? '')
    const { id, account } = now
    return {
      exchange: {
        ...now,
        place,
        topic,
        introduced: true,
        answered: now.given,
        lastAt: clock.now(),
      },
      keys: topic === null ? [] : [topicKey(group, topic)],
      ours: [{ id: landed.id, account, exchange: id, at: clock.now() }],
    }
  }

  async function moved(
    tenant: string,
    id: string,
    event: SendEvent,
    more: Partial<Sending> = {},
  ): Promise<Fated | null> {
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const read = await store.sending(tenant, id)
      if (read.kind !== 'read' || read.value === null) return null
      const before = read.value
      const { state, act } = sendStep(before.state, event)
      if (act === null && (state === null || state === before.state))
        return { sending: before, act }
      const next = { ...before, ...more, state: state ?? before.state }
      const sending: Sending = isSettled(next.state) ? { ...next, text: '', due: null } : next
      const command = await alongWith(tenant, before, sending, act)
      if (command === null) return null
      const written = await register.write(tenant, { ...command, sending })
      if (written === 'written') return { sending: { ...sending, text: next.text }, act }
      // Whether it stands is seen by reading it again.
      if (written !== 'stale' && written !== 'unknown') return null
    }
    return null
  }

  async function alongWith(
    tenant: string,
    before: Sending,
    sending: Sending,
    act: string | null,
  ): Promise<WriteCommand | null> {
    if (sending.landed === null && act !== 'tell') return {}
    const read = await store.exchange(tenant, before.exchange)
    if (read.kind !== 'read' || read.value === null) return null
    if (sending.landed !== null) return landedIn(read.value, sending.landed)
    const about = { who: '', text: before.text, at: before.at }
    return { owes: [owedOf('unsure', before.id, read.value, about)] }
  }

  return moved
}
export type Fates = ReturnType<typeof createFates>
