import {
  dispatchOf,
  placeKey,
  threadKey,
  topicKey,
  type Dispatch,
  type Exchange,
  type Heard,
  type StopReason,
  stepOf,
} from '@omne-harness/im-contract'
import { briefReader } from './briefs.ts'
import { beginsThread, changed, heldOf, mayAnswerUs, NotTaken, ownIn, renewed } from './heeding.ts'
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
type Speaking = Readonly<{
  who: Readonly<{ platform: string; account: string }> | null
  word: OtherThanWords | null
  isThem: boolean
}>
const NOBODY: Speaking = { who: null, word: null, isThem: false }
const isOurs = ({ from }: Heard, self: string): boolean => from.id === self || from.kind === 'bot'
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
    said: Heard,
    cursor: string | null,
  ): Promise<void> {
    // A clock that runs ahead there would have it wait for its own time to come.
    const now = clock.now()
    const heard = said.at > now ? { ...said, at: now } : said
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
      const answer = await register.write(tenant, {
        ...command,
        keys: isNew ? keys : [],
        account: { id: account, note: { cursor } },
      })
      if (answer === 'written' && typeof says === 'string') on.says(heard.from.id, says)
      if (answer === 'written' || answer === 'repeated') return
      if (answer !== 'stale') throw new NotTaken()
    }
    throw new NotTaken()
  }

  async function speakerOf(
    tenant: string,
    { use, boundAs }: HeardOn,
    heard: Heard,
    isFound: boolean,
  ): Promise<Speaking> {
    if (boundAs === null) return NOBODY
    const who = { platform: boundAs, account: heard.from.id }
    const word = heldOf(await person.readsAs(tenant, use.account, heard))
    // Who speaks is asked only where it decides something: a word of a group that nobody here heeds costs no look.
    const isHeeded = isFound || heard.place.kind === 'private' || heard.addressed === 'yes'
    const isThem = word !== 'spilt' && isHeeded && heldOf(await person.isThem(tenant, who))
    return { who, word, isThem }
  }

  /** The talk it belongs to as it stands, and as it would begin where there is none. */
  async function talkOf(
    tenant: string,
    use: AccountInUse,
    heard: Heard,
    { found, isThem, key }: Readonly<{ found: Exchange | null; isThem: boolean; key: string }>,
  ): Promise<Readonly<{ exchange: Exchange | null; at: Exchange }>> {
    const hasTopics = providers.of(tenant, use.platform)?.about.topics === true
    if (!isThem && beginsThread(heard, hasTopics, found)) {
      const own = { ...heard, topic: ownIn(heard) }
      return { exchange: null, at: opened(threadKey(use.account, own, null), use.account, own) }
    }
    const exchange = found && (await renewed(talks, tenant, found))
    return { exchange, at: exchange ?? opened(key, use.account, heard) }
  }

  async function does(
    tenant: string,
    dispatch: Exclude<Dispatch, { kind: 'ignore' | 'binding' | 'card' }>,
    { at, heard, aside }: Readonly<{ at: Exchange; heard: Heard; aside: WriteCommand }>,
    from: Readonly<{ use: AccountInUse; isThem: boolean; isLate: boolean }>,
  ): Promise<Judged | null> {
    if (dispatch.kind === 'change') {
      const command = await changed(store, tenant, at, heard, from.isThem)
      return command && { command }
    }
    if (from.isThem && dispatch.kind === 'tell' && dispatch.what !== 'late')
      return { command: aside, says: SAYS[dispatch.what] }
    const command = commandOf(dispatch, at, heard, from)
    return command && { command }
  }

  async function judged(
    tenant: string,
    { isKnown, exchange: found, quoted }: Heeded,
    on: HeardOn,
    heard: Heard,
    first: string,
  ): Promise<Judged | null> {
    const { use } = on
    const age = Date.parse(clock.now()) - Date.parse(heard.at)
    if (isKnown || isOurs(heard, on.self) || age > limits.keptMs) return null
    const isLate = age > limits.lateMs
    if (found === null && (await mayAnswerUs(store, tenant, use.account, heard)))
      throw new NotTaken()
    const key = quoted ?? first
    const aside = { word: closed(key, use.account, heard) }
    const { who, word, isThem } = await speakerOf(tenant, on, heard, found !== null)
    const takes = async (what: OtherThanWords): Promise<Judged | null> => {
      if (who === null) return null
      const where = { account: use.account, who, heard }
      return { command: aside, says: heldOf(await person.takes(tenant, what, where)) }
    }
    if (word === 'spilt') return takes(word)
    const { exchange, at } = await talkOf(tenant, use, heard, { found, isThem, key })
    const brief = heldOf(await briefOf(tenant, at))
    const dispatch = dispatchOf({
      heard,
      speaker: isThem ? 'self' : heard.from.kind,
      late: isLate,
      known: null,
      word,
      exchange,
      brief: brief !== null,
      gone: true,
      asPerson: on.asPerson,
    })
    if (dispatch.kind === 'ignore') return null
    if (dispatch.kind === 'binding' || dispatch.kind === 'card') return takes(dispatch.kind)
    return does(tenant, dispatch, { at, heard, aside }, { use, isThem, isLate })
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
