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
import type { StoreRead, WriteCommand } from './command.ts'
import type { Heeded } from './store.ts'
import { closed, commandOf, endedWith, heardIn, opened } from './taking-down.ts'

/** What was heard could not be written down: whoever brought it must not call it taken. */
export class NotTaken extends Error {
  constructor() {
    super('what was heard could not be written down')
  }
}
const read = <T>(answer: StoreRead<T>): T => {
  if (answer.kind !== 'read') throw new NotTaken()
  return answer.value
}
export type HeardOn = Readonly<{
  use: AccountInUse
  self: string
  asPerson: boolean
  /** The platform as an account on it is bound under; null: nobody there can be taken for the person. */
  boundAs: string | null
  /** Says something back to whoever spoke, in private, once and never again. */
  says(to: Heard, text: string): void
}>
type Judged = Readonly<{ command: WriteCommand; says?: string | null }>

/** What the person themselves hears back where there is nothing for the assistant to do with their words. */
const SAYS = {
  'self-spoke': '这里我只认卡片上的按钮。有事要我办，请回应用里说。',
  'no-brief': '这段话我还不能替你接着回：应用的「IM」页里没有写到这里的代答说明。',
} as const

/** Takes down what is heard. It stands before the platform is told that it arrived, so what falls after that is found again. */
export function createHearing(deps: Deps, register: Register) {
  const { store, clock, limits, briefs, person } = deps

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
    on: HeardOn,
    heard: Heard,
    cursor: string | null,
  ): Promise<void> {
    const { account } = on.use
    const first = threadKey(account, heard, null)
    // Named in the open of a room, somebody opens a thread there; their next word may hang on it or not.
    const group = placeKey(account, heard.place, heard.from.id)
    const own = heard.kind === 'said' ? heard.id.slice(heard.id.lastIndexOf(':') + 1) : null
    const keys = [first, ...(heard.topic === null && own !== null ? [topicKey(group, own)] : [])]
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const read = await store.heeds(tenant, { account, id: heard.id, keys, quotes: heard.quotes })
      if (read.kind !== 'read') throw new NotTaken()
      const judgement = await judged(tenant, read.value, on, heard, first)
      if (judgement === null) return
      const { command, says } = judgement
      const isNew = command.exchange?.version === 0
      const answer = await register.write(tenant, {
        ...command,
        ...(isNew ? { keys } : {}),
        account: { id: account, note: { cursor } },
      })
      if (answer === 'written' && typeof says === 'string') on.says(heard, says)
      if (answer === 'written' || answer === 'repeated') return
      if (answer !== 'stale') throw new NotTaken()
    }
    throw new NotTaken()
  }

  async function judged(
    tenant: string,
    { isKnown, exchange, quoted }: Heeded,
    { use, self, asPerson, boundAs }: HeardOn,
    heard: Heard,
    first: string,
  ): Promise<Judged | null> {
    if (isKnown || heard.from.id === self || heard.from.kind === 'bot') return null
    const age = Date.parse(clock.now()) - Date.parse(heard.at)
    if (age > limits.keptMs) return null
    if (exchange === null && (await mayAnswerUs(tenant, use.account, heard))) throw new NotTaken()
    const key = quoted ?? first
    const at = exchange ?? opened(key, use.account, heard)
    const brief = await briefs.covers(tenant, at)
    if (brief.kind !== 'read') throw new NotTaken()
    const who = boundAs === null ? null : { platform: boundAs, account: heard.from.id }
    const isPrivate = heard.place.kind === 'private'
    const word =
      who !== null && isPrivate && heard.kind === 'said'
        ? read(await person.readsAs(tenant, use.account, heard))
        : null
    // Who speaks is asked only where it decides something: a word of a group that nobody here heeds costs no look.
    const isHeeded = exchange !== null || isPrivate || heard.addressed === 'yes'
    const isThem = who !== null && isHeeded && read(await person.isThem(tenant, who))
    const dispatch = dispatchOf({
      heard,
      speaker: isThem ? 'self' : heard.from.kind,
      late: age > limits.lateMs,
      known: null,
      word,
      exchange,
      brief: brief.value,
      gone: true,
      asPerson,
    })
    const aside = { word: closed(key, use.account, heard) }
    switch (dispatch.kind) {
      case 'ignore':
        return null
      case 'binding':
      case 'card':
        return who === null
          ? null
          : {
              command: aside,
              says: read(
                await person.takes(tenant, dispatch.kind, { account: use.account, who, heard }),
              ),
            }
      case 'change': {
        const command = await changed(tenant, at, use.account, heard)
        return command && { command }
      }
      default: {
        if (isThem && dispatch.kind === 'tell' && dispatch.what !== 'late')
          return { command: aside, says: SAYS[dispatch.what] }
        const command = commandOf(dispatch, at, heard, { use, isThem })
        return command && { command }
      }
    }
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
