import {
  dispatchOf,
  placeKey,
  threadKey,
  topicKey,
  type Exchange,
  type Heard,
  type StopReason,
  stepOf,
} from '@omne-harness/im-contract'
import type { Deps } from './deps.ts'
import type { AccountInUse } from './ports.ts'
import type { Register } from './register.ts'
import type { WriteCommand } from './command.ts'
import type { Heeded } from './store.ts'
import { closed, commandOf, endedWith, heardIn, opened } from './taking-down.ts'

/** What was heard could not be written down: whoever brought it must not call it taken. */
export class NotTaken extends Error {
  constructor() {
    super('what was heard could not be written down')
  }
}
export type HeardOn = Readonly<{ use: AccountInUse; self: string; asPerson: boolean }>

/** Takes down what is heard. It stands before the platform is told that it arrived, so what falls after that is found again. */
export function createHearing(deps: Deps, register: Register) {
  const { store, clock, limits, briefs } = deps

  async function changed(
    tenant: string,
    exchange: Exchange,
    account: string,
    heard: Heard,
  ): Promise<WriteCommand | null> {
    const original = await store.word(tenant, account, heard.of ?? '')
    if (original.kind !== 'read') throw new NotTaken()
    const kept = original.value
    // What was not handed over yet goes in as it reads now, or not at all.
    if (kept !== null && kept.no > (exchange.handing ?? exchange.given)) {
      const text = heard.kind === 'withdrawn' ? '' : heard.text
      const id = closed(exchange.id, account, heard)
      return {
        exchange,
        rewords: {
          ...kept,
          text,
          files: heard.kind === 'withdrawn' ? [] : heard.files,
          kind: heard.kind === 'withdrawn' ? 'withdrawn' : 'said',
        },
        word: id,
      }
    }
    if (exchange.state !== 'talking' && exchange.state !== 'taken') return null
    return heardIn(exchange, account, heard)
  }

  /** Takes down one thing heard. Rejects when it could not be, and then nothing of it stands. */
  async function taken(
    tenant: string,
    { use, self, asPerson }: HeardOn,
    heard: Heard,
    cursor: string | null,
  ): Promise<void> {
    const { account } = use
    const first = threadKey(account, heard, null)
    // Named in the open of a room, somebody opens a thread there; their next word may hang on it or not.
    const group = placeKey(account, heard.place, heard.from.id)
    const own = heard.kind === 'said' ? heard.id.slice(heard.id.lastIndexOf(':') + 1) : null
    const keys = [first, ...(heard.topic === null && own !== null ? [topicKey(group, own)] : [])]
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const read = await store.heeds(tenant, { account, id: heard.id, keys, quotes: heard.quotes })
      if (read.kind !== 'read') throw new NotTaken()
      const command = await judged(tenant, read.value, { use, self, asPerson }, heard, first)
      if (command === null) return
      const isNew = command.exchange?.version === 0
      const answer = await register.write(tenant, {
        ...command,
        ...(isNew ? { keys: [first] } : {}),
        account: { id: account, note: { cursor } },
      })
      if (answer === 'written' || answer === 'repeated') return
      if (answer !== 'stale') throw new NotTaken()
    }
    throw new NotTaken()
  }

  async function judged(
    tenant: string,
    { isKnown, exchange, quoted }: Heeded,
    { use, self, asPerson }: HeardOn,
    heard: Heard,
    first: string,
  ): Promise<WriteCommand | null> {
    if (isKnown || heard.from.id === self || heard.from.kind === 'bot') return null
    const age = Date.parse(clock.now()) - Date.parse(heard.at)
    // Of what is older than the ids that are kept, nobody can tell whether it was taken down.
    if (age > limits.keptMs) return null
    if (exchange === null && (await mayAnswerUs(tenant, use.account, heard))) throw new NotTaken()
    const key = quoted ?? first
    const at = exchange ?? opened(key, use.account, heard)
    const brief = await briefs.covers(tenant, at)
    if (brief.kind !== 'read') throw new NotTaken()
    const dispatch = dispatchOf({
      heard,
      speaker: heard.from.kind,
      late: age > limits.lateMs,
      known: null,
      word: null,
      exchange,
      brief: brief.value,
      gone: true,
      asPerson,
    })
    if (dispatch.kind === 'ignore' || dispatch.kind === 'binding' || dispatch.kind === 'card')
      return null
    if (dispatch.kind === 'change') return changed(tenant, at, use.account, heard)
    return commandOf(dispatch, at, heard, use)
  }

  /** It hangs on a thread nobody knows, in a group where something of ours may have opened one: until that is known, it cannot be told whose it is. */
  async function mayAnswerUs(
    tenant: string,
    account: string,
    { place, topic }: Heard,
  ): Promise<boolean> {
    if (topic === null || place.kind !== 'group') return false
    const read = await store.goingOn(tenant, account, place.id)
    if (read.kind !== 'read') throw new NotTaken()
    return read.value.some(({ isUnsettled }) => isUnsettled)
  }

  async function removed(tenant: string, account: string, place: string): Promise<void> {
    const read = await store.goingOn(tenant, account, place)
    if (read.kind !== 'read') throw new NotTaken()
    for (const { exchange } of read.value) await stops(tenant, exchange.id, 'removed')
  }

  async function stops(tenant: string, id: string, why: StopReason): Promise<void> {
    const answer = await register.change(tenant, id, async now => {
      const step = stepOf(now, { kind: 'stop', why })
      if (step.kind !== 'to') return { answer: null }
      const kept = await store.words(tenant, id)
      if (kept.kind !== 'read') throw new NotTaken()
      return {
        command: endedWith(now, step.next, step.along.tells, kept.value, clock.now()),
        answer: null,
      }
    })
    if (answer.kind !== 'read') throw new NotTaken()
  }
  return { taken, removed, stops }
}
export type Hearing = ReturnType<typeof createHearing>
