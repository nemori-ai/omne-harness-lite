import {
  dispatchOf,
  placeKey,
  threadKey,
  topicKey,
  type Heard,
  type StopReason,
  stepOf,
} from '@omne-harness/im-contract'
import { briefReader } from './briefs.ts'
import { changed, hangs, heldOf, mayAnswerUs, NotTaken, ownIn, renewed } from './heeding.ts'
import type { Deps } from './deps.ts'
import type { AccountInUse } from './ports.ts'
import type { OtherThanWords } from './person.ts'
import type { Register } from './register.ts'
import type { WriteCommand } from './command.ts'
import type { Heeded } from './store.ts'
import { closed, commandOf, endedWith, opened } from './taking-down.ts'

export type HeardOn = Readonly<{
  use: AccountInUse
  self: string
  asPerson: boolean
  boundAs: string | null
  says(person: string, text: string): void
}>
type Judged = Readonly<{ command: WriteCommand; says?: string | null }>

/** What the person themselves hears back where there is nothing for the assistant to do with their words. */
const SAYS = {
  'self-spoke': '这里我只认卡片上的按钮。有事要我办，请回应用里说。',
  'no-brief': '这段话我还不能替你接着回：应用的「IM」页里没有写到这里的代答说明。',
} as const

/** Takes down what is heard. It stands before the platform is told that it arrived, so what falls after that is found again. */
export function createHearing(deps: Deps, register: Register) {
  const { store, clock, limits, person, talks, providers } = deps
  const briefOf = briefReader(store)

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
    const own = heard.kind === 'said' ? ownIn(heard) : null
    const keys = [first, ...(heard.topic === null && own !== null ? [topicKey(group, own)] : [])]
    for (let attempt = 0; attempt < register.attempts; attempt += 1) {
      const read = await store.heeds(tenant, { account, id: heard.id, keys, quotes: heard.quotes })
      if (read.kind !== 'read') throw new NotTaken()
      const judgement = await judged(tenant, read.value, on, heard, first)
      if (judgement === null) return
      const { command, says } = judgement
      const isNew = command.exchange?.version === 0
      const also = command.keys ?? []
      const answer = await register.write(tenant, {
        ...command,
        keys: isNew ? [...new Set([...keys, ...also])] : also,
        account: { id: account, note: { cursor } },
      })
      if (answer === 'written' && typeof says === 'string') on.says(heard.from.id, says)
      if (answer === 'written' || answer === 'repeated') return
      if (answer !== 'stale') throw new NotTaken()
    }
    throw new NotTaken()
  }

  async function judged(
    tenant: string,
    { isKnown, exchange: found, quoted }: Heeded,
    { use, self, asPerson, boundAs }: HeardOn,
    heard: Heard,
    first: string,
  ): Promise<Judged | null> {
    if (isKnown || heard.from.id === self || heard.from.kind === 'bot') return null
    const age = Date.parse(clock.now()) - Date.parse(heard.at)
    if (age > limits.keptMs) return null
    if (found === null && (await mayAnswerUs(store, tenant, use.account, heard)))
      throw new NotTaken()
    const exchange = found && (await renewed(talks, tenant, found))
    const key = quoted ?? first
    const at = exchange ?? opened(key, use.account, heard)
    const brief = await briefOf(tenant, at)
    if (brief.kind !== 'read') throw new NotTaken()
    const who = boundAs === null ? null : { platform: boundAs, account: heard.from.id }
    const isPrivate = heard.place.kind === 'private'
    const aside = { word: closed(key, use.account, heard) }
    const word = who === null ? null : heldOf(await person.readsAs(tenant, use.account, heard))
    const takes = async (what: OtherThanWords) =>
      who === null
        ? null
        : {
            command: aside,
            says: heldOf(await person.takes(tenant, what, { account: use.account, who, heard })),
          }
    if (word === 'spilt') return takes(word)
    // Who speaks is asked only where it decides something: a word of a group that nobody here heeds costs no look.
    const isHeeded = exchange !== null || isPrivate || heard.addressed === 'yes'
    const isThem = who !== null && isHeeded && heldOf(await person.isThem(tenant, who))
    const dispatch = dispatchOf({
      heard,
      speaker: isThem ? 'self' : heard.from.kind,
      late: age > limits.lateMs,
      known: null,
      word,
      exchange,
      brief: brief.value !== null,
      gone: true,
      asPerson,
    })
    switch (dispatch.kind) {
      case 'ignore':
        return null
      case 'binding':
      case 'card':
        return takes(dispatch.kind)
      case 'change': {
        const command = await changed(store, tenant, at, heard, isThem)
        return command && { command }
      }
      default: {
        if (isThem && dispatch.kind === 'tell' && dispatch.what !== 'late')
          return { command: aside, says: SAYS[dispatch.what] }
        const command = commandOf(dispatch, at, heard, { use, isThem })
        const hasTopics = providers.of(tenant, use.platform)?.about.topics === true
        return command && { command: isThem ? command : hangs(use, hasTopics, command, heard) }
      }
    }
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
