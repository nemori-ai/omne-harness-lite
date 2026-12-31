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
import type { Deps } from './deps.ts'
import type { AccountInUse } from './ports.ts'
import type { Register } from './register.ts'
import type { Owed, Word } from './records.ts'
import type { WriteCommand } from './command.ts'
import type { Heeded } from './store.ts'

/** What was heard could not be written down: whoever brought it must not call it taken. */
export class NotTaken extends Error {
  constructor() {
    super('what was heard could not be written down')
  }
}
export type HeardOn = Readonly<{ use: AccountInUse; self: string; asPerson: boolean }>

const nameOf = ({ place, with: other }: Pick<Exchange, 'place' | 'with'>): string =>
  other?.name ?? place.name
export const owedOf = (
  kind: Owed['kind'],
  id: string,
  exchange: Exchange,
  about: Readonly<{ who: string; text: string; at: string }>,
): Owed => ({ id: `${kind}/${id}`, kind, exchange: exchange.id, place: nameOf(exchange), ...about })

export const opened = (
  id: string,
  account: string,
  {
    place,
    topic,
    from,
    at,
  }: Pick<Heard, 'place' | 'topic' | 'at'> & Readonly<{ from: Pick<Heard['from'], 'id' | 'name'> }>,
): Exchange => ({
  id,
  account,
  place,
  with: place.kind === 'private' ? { id: from.id, name: from.name } : null,
  topic,
  state: 'talking',
  why: null,
  home: { kind: 'reply', session: null },
  heard: 0,
  given: 0,
  batch: 0,
  answered: 0,
  handing: null,
  noted: false,
  outsiders: false,
  onlyDrafts: false,
  introduced: false,
  sentAt: [],
  lastAt: at,
  version: 0,
})

/** Takes down what is heard. It stands before the platform is told that it arrived, so what falls after that is found again. */
export function createHearing(deps: Deps, register: Register) {
  const { store, clock, limits, briefs } = deps

  const wordOf = (exchange: Exchange, account: string, heard: Heard): Word => ({
    id: heard.id,
    account,
    exchange: exchange.id,
    no: exchange.heard + 1,
    kind: heard.kind,
    of: heard.of,
    from: { id: heard.from.id, name: heard.from.name },
    own: false,
    meanwhile: exchange.state === 'taken',
    text: heard.text,
    files: heard.files,
    at: heard.at,
  })
  const with_ = (exchange: Exchange, account: string, heard: Heard): WriteCommand => ({
    exchange: {
      ...exchange,
      heard: exchange.heard + 1,
      outsiders:
        exchange.outsiders || heard.from.kind === 'outsider' || heard.from.kind === 'unknown',
      lastAt: heard.at > exchange.lastAt ? heard.at : exchange.lastAt,
    },
    word: wordOf(exchange, account, heard),
  })
  const closed = (exchange: string, account: string, heard: Heard): Word => ({
    ...wordOf({ ...opened(exchange, account, heard) }, account, heard),
    no: 0,
    text: '',
    files: [],
  })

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
        rewords: { ...kept, text, kind: heard.kind === 'withdrawn' ? 'withdrawn' : 'said' },
        word: id,
      }
    }
    if (exchange.state !== 'talking' && exchange.state !== 'taken') return null
    return with_(exchange, account, heard)
  }

  function told(
    what: Owed['kind'],
    exchange: Exchange,
    { use, heard }: Readonly<{ use: AccountInUse; heard: Heard }>,
  ): WriteCommand {
    const about = { who: heard.from.name, text: heard.text, at: heard.at }
    return {
      word: closed(exchange.id, use.account, heard),
      owes: [owedOf(what, `${use.account}/${heard.id}`, exchange, about)],
    }
  }

  function commandOf(
    dispatch: Exclude<Dispatch, { kind: 'ignore' | 'binding' | 'card' | 'change' }>,
    exchange: Exchange,
    heard: Heard,
    use: AccountInUse,
  ): WriteCommand | null {
    if (dispatch.kind === 'tell')
      return told(dispatch.what === 'late' ? 'late' : 'somebody-looks-for-you', exchange, {
        use,
        heard,
      })
    if (dispatch.kind === 'open') return with_(exchange, use.account, heard)
    const { step } = dispatch
    const next = step.kind === 'to' ? step.next : exchange
    if (step.along.tells !== null) return told(step.along.tells, exchange, { use, heard })
    if (step.along.word === 'drop' && step.kind === 'stays') return null
    return step.along.word === 'drop' ? { exchange: next } : with_(next, use.account, heard)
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
    const key = quoted ?? first
    const at = exchange ?? opened(key, use.account, heard)
    const brief = await briefs.covers(tenant, at)
    if (brief.kind !== 'read') throw new NotTaken()
    const dispatch = dispatchOf({
      heard,
      speaker: heard.from.kind,
      late: Date.parse(clock.now()) - Date.parse(heard.at) > limits.lateMs,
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

  async function removed(tenant: string, account: string, place: string): Promise<void> {
    const read = await store.goingOn(tenant, account, place)
    if (read.kind !== 'read') throw new NotTaken()
    for (const { exchange } of read.value) await stops(tenant, exchange.id, 'removed')
  }

  async function stops(tenant: string, id: string, why: StopReason): Promise<void> {
    const kept = await store.words(tenant, id)
    const words = kept.kind === 'read' ? kept.value.filter(({ text }) => text !== '') : []
    const answer = await register.change(tenant, id, async now => {
      const step = stepOf(now, { kind: 'stop', why })
      if (step.kind !== 'to') return { answer: null }
      return {
        command: endedWith(now, step.next, step.along.tells, words, clock.now()),
        answer: null,
      }
    })
    if (answer.kind !== 'read') throw new NotTaken()
  }
  return { taken, removed, stops }
}
export type Hearing = ReturnType<typeof createHearing>

/** An exchange that ends or stops lets go of the words it kept; what nobody answered goes to the person first. */
export function endedWith(
  before: Exchange,
  next: Exchange,
  tells: Owed['kind'] | null,
  words: readonly Word[],
  at: string,
): WriteCommand {
  const who = [...new Set(words.map(({ from }) => from.name))].join('、')
  const text = words.map(({ from, text: said }) => `${from.name}：${said}`).join('\n')
  const heard = { ...next, given: next.heard, answered: next.heard, handing: null }
  return {
    exchange: heard,
    forgets: { exchange: before.id, upTo: before.heard },
    owes:
      tells === null
        ? []
        : [owedOf(tells, `${before.id}/${String(before.version)}`, before, { who, text, at })],
  }
}
