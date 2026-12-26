import type { UserAttachment } from '@omne-harness/session-protocol'
import { DeviceWrites, within, type DeviceDrafts } from './device-writes.ts'
import {
  NO_DRAFT,
  readDraft,
  readSent,
  writtenDraft,
  writtenSent,
  type KeptDraft,
  type SentWords,
} from './kept-draft.ts'
import type { MentionRefusal } from './notices.ts'
import { fateFound, fateOf, type SentFate } from './sent-fate.ts'
import type { SendAnswer, SendQueryAnswer } from './session-machine.ts'
import {
  chipsBetween,
  hasRoomFor,
  inFront,
  joined,
  toldApart,
  TOO_MANY,
  type Pointed,
  type Refusal,
  type Words,
} from './words.ts'

type Given = Readonly<{ words: Words; attachments: readonly UserAttachment[] }>

export type { DeviceDrafts } from './device-writes.ts'

export type DraftField = Readonly<{
  restore: (given: Given) => void
  putBack: (given: Given) => void
}>

export type DraftSays = Readonly<{ note: string | null; lost: readonly string[]; isKept: boolean }>

export type NotTaken = Readonly<{ why: string | null; mention?: MentionRefusal; isUnsure?: true }>

/** `isOut`: its answer is still to come to this page. */
export type UnderWay = SentWords & Readonly<{ isOut: boolean }>

type Held = {
  draft: KeptDraft
  sent: readonly SentWords[]
  standing: 'reading' | 'read' | 'sealed'
  isLate: boolean
  says: DraftSays
  field: DraftField | null
  readonly out: Set<string>
  /** Taken away here, and not yet from the device: what they carried is still to be written elsewhere. */
  readonly gone: Set<string>
  readonly orders: Map<string, number>
  readonly writes: DeviceWrites
  reading: Promise<void>
}

const QUIET: DraftSays = { note: null, lost: [], isKept: true }
const LONGEST_WAIT_MS = 3_000
const NOT_SENT = '这一句没有发出去'
const UNSURE = '它可能已经发出去了，再发就是另一句'

const isBare = ({ words, attachments, unfinished }: KeptDraft): boolean =>
  words.text === '' && attachments.length === 0 && unfinished.length === 0

const keyOf = (account: string, session: string): string => JSON.stringify([account, session])
const sentKeyOf = (account: string, session: string, acceptId: string): string =>
  JSON.stringify([account, session, acceptId])

const without = (all: readonly string[], names: readonly string[]): readonly string[] =>
  names.reduce((left, name) => {
    const at = left.indexOf(name)
    return at === -1 ? left : left.toSpliced(at, 1)
  }, all)

const sameWords = (one: Words, other: Words): boolean =>
  one.text === other.text && one.chips === other.chips

const REFUSED: Readonly<Record<string, string>> = {
  gone: '不在了，或这个会话碰不到',
  'no-source': '这一种现在点不了',
  unavailable: '这一种现在核不了，可以再发',
  'too-long': '选中的原文太长，选短一些再发',
}

function marked({ words, mentions = [] }: SentWords, { mention, why, movedTo }: MentionRefusal) {
  const refusal: Refusal = {
    text: REFUSED[why] ?? '没有核过',
    ...(movedTo === undefined ? {} : { movedTo }),
  }
  const { at, shown } = mentions[mention] ?? {}
  const chips = words.chips.map(chip => (chip.from === at?.from ? { ...chip, refusal } : chip))
  return { words: { ...words, chips }, why: `${shown ?? '指着的一样'} ${refusal.text}` }
}

export type Outbox = Readonly<{
  sent: (session: string, sent: SentWords) => void
  /** It is about to be handed over: resolves once it is on this device, or cannot be. */
  leaving: (session: string, sent: SentWords) => Promise<void>
  answered: (session: string, acceptId: string, answer: SendAnswer) => void
  found: (session: string, acceptId: string, answer: SendQueryAnswer) => void
  taken: (session: string, acceptId: string) => void
  resent: (session: string, from: string, ids: Pick<SentWords, 'acceptId' | 'inputId'>) => void
  /** False: there is nothing of it here to put back. */
  putBack: (session: string, acceptId: string, notTaken: NotTaken) => boolean
  underWay: (session: string) => Promise<readonly UnderWay[]>
}>

/** What is written and not sent, and what is sent and not known to be taken: it outlives the page that shows it. */
export class DraftDesk {
  readonly #device: DeviceDrafts | undefined
  readonly #held = new Map<string, Held>()
  readonly #listeners = new Set<() => void>()
  readonly #patience: number

  constructor(device?: DeviceDrafts, patience = LONGEST_WAIT_MS) {
    this.#device = device
    this.#patience = patience
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  readonly says = (account: string, session: string): DraftSays =>
    this.#held.get(keyOf(account, session))?.says ?? QUIET

  show(account: string, session: string, field: DraftField): () => void {
    const held = this.#of(account, session)
    held.field = field
    if (held.standing !== 'reading') this.#restore(held, field)
    return () => {
      if (held.field === field) held.field = null
    }
  }

  write(account: string, session: string, words: Words): void {
    const held = this.#of(account, session)
    if (sameWords(held.draft.words, words)) return
    if (words.text === '') this.#say(held, { note: null })
    this.#put(account, session, { ...held.draft, words })
  }

  attach(
    account: string,
    session: string,
    { attachments, unfinished }: Pick<KeptDraft, 'attachments' | 'unfinished'>,
  ): void {
    const { draft } = this.#of(account, session)
    if (
      JSON.stringify([draft.attachments, draft.unfinished]) ===
      JSON.stringify([attachments, unfinished])
    )
      return
    this.#put(account, session, { ...draft, attachments, unfinished })
  }

  point(account: string, session: string, things: readonly Pointed[]): true | string {
    const { draft, field } = this.#of(account, session)
    const { text, chips } = draft.words
    if (!hasRoomFor(chips, things.length)) return TOO_MANY
    const told = things.map(each => toldApart(each, chips))
    if (field !== null) field.putBack({ words: chipsBetween('', told, ''), attachments: [] })
    else {
      const words = joined(draft.words, chipsBetween(text, told, ''))
      this.#put(account, session, { ...draft, words })
    }
    return true
  }

  landed(account: string, session: string, names: readonly string[]): void {
    const held = this.#of(account, session)
    const unfinished = without(held.draft.unfinished, names)
    if (unfinished.length < held.draft.unfinished.length)
      this.#put(account, session, { ...held.draft, unfinished })
    this.#say(held, { lost: without(held.says.lost, names) })
  }

  sent(account: string, session: string, sent: SentWords): void {
    const held = this.#of(account, session)
    held.out.add(sent.acceptId)
    this.#say(held, { note: null, lost: [] })
    held.sent = [...held.sent, sent]
    this.#keepSent(account, session, sent.acceptId)
  }

  async leaving(account: string, session: string, sent: SentWords): Promise<void> {
    const held = this.#of(account, session)
    const { acceptId } = sent
    if (held.sent.every(each => each.acceptId !== acceptId)) this.sent(account, session, sent)
    held.out.add(acceptId)
    await held.writes.landed(sentKeyOf(account, session, acceptId))
  }

  resent(
    account: string,
    session: string,
    from: string,
    ids: Pick<SentWords, 'acceptId' | 'inputId'>,
  ): void {
    const { why: _why, ...unsent } = this.#without(account, session, from, true) ?? {}
    if ('words' in unsent) this.sent(account, session, { ...unsent, ...ids })
  }

  answered(account: string, session: string, acceptId: string, answer: SendAnswer): void {
    const held = this.#of(account, session)
    held.out.delete(acceptId)
    const sent = held.sent.find(each => each.acceptId === acceptId)
    if (sent !== undefined)
      this.#settle(account, session, sent, fateOf(answer, sent.isUnsure === true))
  }

  found(account: string, session: string, acceptId: string, answer: SendQueryAnswer): void {
    const { sent } = this.#of(account, session)
    const asked = sent.find(each => each.acceptId === acceptId)
    if (asked !== undefined) this.#settle(account, session, asked, fateFound(answer))
  }

  taken(account: string, session: string, acceptId: string): void {
    this.#without(account, session, acceptId, true)
  }

  #settle(account: string, session: string, sent: SentWords, fate: SentFate): void {
    const { acceptId } = sent
    if (fate.kind === 'taken') return this.taken(account, session, acceptId)
    if (fate.kind === 'back') return void this.putBack(account, session, acceptId, fate)
    const held = this.#of(account, session)
    const now: SentWords =
      fate.kind === 'unsent' ? { ...sent, why: fate.notice.text } : { ...sent, isUnsure: true }
    held.sent = held.sent.map(each => (each === sent ? now : each))
    this.#keepSent(account, session, acceptId)
  }

  putBack(
    account: string,
    session: string,
    acceptId: string,
    { why, mention, isUnsure }: NotTaken,
  ): boolean {
    const held = this.#of(account, session)
    const back = this.#without(account, session, acceptId)
    if (back === undefined) return false
    if (mention === undefined) this.#giveBack(held, [back], why)
    else {
      const given = marked(back, mention)
      this.#giveBack(held, [{ ...back, words: given.words }], given.why)
    }
    if (isUnsure) this.#say(held, { note: UNSURE })
    this.#put(account, session, held.draft)
    return true
  }

  readonly outbox = (account: string): Outbox => ({
    sent: (...told) => this.sent(account, ...told),
    leaving: (...told) => this.leaving(account, ...told),
    answered: (...told) => this.answered(account, ...told),
    found: (...told) => this.found(account, ...told),
    taken: (...told) => this.taken(account, ...told),
    resent: (...told) => this.resent(account, ...told),
    putBack: (...told) => this.putBack(account, ...told),
    underWay: session => this.underWay(account, session),
  })

  async underWay(account: string, session: string): Promise<readonly UnderWay[]> {
    const held = this.#of(account, session)
    await held.reading
    return held.sent.map(each => ({ ...each, isOut: held.out.has(each.acceptId) }))
  }

  readonly allKept = async (): Promise<boolean> => {
    const all = [...this.#held.values()]
    const kept = await Promise.all(
      all.map(async held => {
        const { reading, writes } = held
        const inTime = await Promise.all([within(this.#patience, reading), writes.settled()])
        if (inTime.every(Boolean)) return this.#isKept(held)
        return isBare(held.draft) && held.sent.length === 0
      }),
    )
    return kept.every(Boolean)
  }

  #of(account: string, session: string): Held {
    const key = keyOf(account, session)
    const known = this.#held.get(key)
    if (known !== undefined) return known
    const tell = (): void => this.#say(held, { isKept: this.#isKept(held) })
    const held: Held = {
      draft: NO_DRAFT,
      sent: [],
      standing: this.#device === undefined ? 'read' : 'reading',
      isLate: false,
      says: QUIET,
      field: null,
      out: new Set(),
      gone: new Set(),
      orders: new Map(),
      writes: new DeviceWrites(this.#device, tell, this.#patience),
      reading: Promise.resolve(),
    }
    this.#held.set(key, held)
    if (this.#device !== undefined) {
      held.reading = this.#read(account, session, held, this.#device)
      void within(this.#patience, held.reading).then(isInTime => {
        held.isLate = !isInTime
        tell()
      })
    }
    return held
  }

  #isKept({ draft, standing, isLate, writes }: Held): boolean {
    const isUnwritten = standing === 'sealed' || (standing === 'reading' && isLate)
    return writes.isKept && (!isUnwritten || isBare(draft))
  }

  async #read(account: string, session: string, held: Held, device: DeviceDrafts): Promise<void> {
    const [found, before] = await Promise.all([
      device.read(keyOf(account, session)).then(readDraft, () => null),
      this.#sentBefore(account, session, device),
    ])
    held.standing = found === null || before === null ? 'sealed' : 'read'
    const kept = found ?? NO_DRAFT
    const { words, attachments, unfinished } = held.draft
    held.draft = {
      words: inFront(kept.words, words),
      attachments: [...kept.attachments, ...attachments],
      unfinished,
    }
    this.#say(held, { lost: kept.unfinished })
    if (kept.words.text !== '' || kept.attachments.length > 0) held.field?.putBack(kept)
    for (const { sent, order } of before ?? []) held.orders.set(sent.acceptId, order)
    held.sent = [...(before ?? []).map(({ sent }) => sent), ...held.sent]
    if (held.standing === 'sealed') return
    const back = (before ?? []).flatMap(({ sent }) => (sent.why === undefined ? [] : [sent]))
    for (const { acceptId } of back) this.#without(account, session, acceptId)
    this.#giveBack(held, back, back.at(-1)?.why ?? null)
    this.#put(account, session, held.draft)
    for (const key of held.gone) held.writes.put(key, null)
    held.gone.clear()
  }

  async #sentBefore(account: string, session: string, device: DeviceDrafts) {
    const start = `${keyOf(account, session).slice(0, -1)},`
    const keys = await device.identities().catch(() => null)
    if (keys === null) return null
    const read = await Promise.all(
      keys
        .filter(key => key.startsWith(start))
        .map(key => device.read(key).then(readSent, () => null)),
    )
    const own = this.#held.get(keyOf(account, session))?.sent ?? []
    return read
      .flatMap(each => each ?? [])
      .filter(({ sent }) => own.every(({ acceptId }) => acceptId !== sent.acceptId))
      .toSorted((one, other) => one.order - other.order)
  }

  #restore(held: Held, field: DraftField): void {
    const { words, attachments, unfinished } = held.draft
    held.draft = { ...held.draft, unfinished: [] }
    this.#say(held, { lost: [...held.says.lost, ...unfinished] })
    field.restore({ words, attachments })
  }

  #giveBack(held: Held, back: readonly SentWords[], why: string | null): void {
    for (const { words, attachments } of back.toReversed()) {
      const { draft } = held
      held.draft = {
        ...draft,
        words: inFront(words, draft.words),
        attachments: [...attachments, ...draft.attachments],
      }
      held.field?.putBack({ words, attachments })
    }
    if (back.length > 0) this.#say(held, { note: why === null ? NOT_SENT : `${NOT_SENT}：${why}` })
  }

  #without(
    account: string,
    session: string,
    acceptId: string,
    isElsewhere = false,
  ): SentWords | undefined {
    const held = this.#of(account, session)
    const gone = held.sent.find(each => each.acceptId === acceptId)
    held.out.delete(acceptId)
    held.orders.delete(acceptId)
    if (gone === undefined) return undefined
    held.sent = held.sent.filter(each => each !== gone)
    const key = sentKeyOf(account, session, acceptId)
    if (isElsewhere || held.standing === 'read') held.writes.put(key, null)
    else if (held.standing === 'reading') held.gone.add(key)
    return gone
  }

  /** Each has a key of its own, so that a draft written meanwhile, here or in another window, takes none of them away. */
  #keepSent(account: string, session: string, acceptId: string): void {
    const held = this.#of(account, session)
    const sent = held.sent.find(each => each.acceptId === acceptId)
    if (sent === undefined) return
    const order = held.orders.get(acceptId) ?? Math.max(0, ...held.orders.values()) + 1
    held.orders.set(acceptId, order)
    held.writes.put(sentKeyOf(account, session, acceptId), writtenSent(sent, order))
  }

  #put(account: string, session: string, draft: KeptDraft): void {
    const held = this.#of(account, session)
    held.draft = draft
    if (held.standing === 'read')
      held.writes.put(keyOf(account, session), isBare(draft) ? null : writtenDraft(draft))
    else this.#say(held, { isKept: this.#isKept(held) })
  }

  #say(held: Held, says: Partial<DraftSays>): void {
    const next = { ...held.says, ...says }
    if (JSON.stringify(next) === JSON.stringify(held.says)) return
    held.says = next
    for (const listener of Array.from(this.#listeners)) listener()
  }
}
