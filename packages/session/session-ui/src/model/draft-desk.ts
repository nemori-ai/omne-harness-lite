import type { UserAttachment } from '@omne-harness/session-protocol'
import { readDraft, writtenDraft, type KeptDraft, type SentWords } from './kept-draft.ts'
import type { MentionRefusal } from './notices.ts'
import { inFront, NO_WORDS, type Refusal, type Words } from './words.ts'

export type DeviceDrafts = Readonly<{
  read: (key: string) => Promise<unknown>
  write: (key: string, draft: unknown, gone: readonly string[]) => Promise<void>
  remove: (keys: readonly string[]) => Promise<void>
}>

type Given = Readonly<{ words: Words; attachments: readonly UserAttachment[] }>

export type DraftField = Readonly<{
  restore: (given: Given) => void
  putBack: (given: Given) => void
}>

/** What is said beside the field. `lost`: files whose upload did not end, to be attached again. */
export type DraftSays = Readonly<{ note: string | null; lost: readonly string[]; isKept: boolean }>

export type NotTaken = Readonly<{ why: string | null; mention?: MentionRefusal }>

/** One message on its way. `why`: it was not taken, and that is why. `isOut`: its answer is still to come to this page.
 * `isFromBefore`: it was sent by a page that is gone. */
export type UnderWay = SentWords & Readonly<{ isOut: boolean; isFromBefore: boolean }>

type Held = {
  draft: KeptDraft
  standing: 'reading' | 'read' | 'sealed'
  says: DraftSays
  field: DraftField | null
  readonly out: Set<string>
  readonly fromBefore: Set<string>
  reading: Promise<void>
  saving: Promise<void> | null
  isDirty: boolean
}

const EMPTY: KeptDraft = { words: NO_WORDS, attachments: [], unfinished: [], sent: [] }
const QUIET: DraftSays = { note: null, lost: [], isKept: true }
const NOT_SENT = '这一句没有发出去'

const isEmpty = ({ words, attachments, unfinished, sent }: KeptDraft): boolean =>
  words.text === '' && attachments.length === 0 && unfinished.length === 0 && sent.length === 0

const keyOf = (account: string, session: string): string => JSON.stringify([account, session])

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
  resent: (session: string, from: string, ids: Pick<SentWords, 'acceptId' | 'inputId'>) => void
  answered: (session: string, acceptId: string) => void
  taken: (session: string, acceptId: string) => void
  refused: (session: string, acceptId: string, why: string) => void
  notCommitted: (session: string, acceptId: string, why: string) => void
  putBack: (session: string, acceptId: string, notTaken: NotTaken) => void
  underWay: (session: string) => Promise<readonly UnderWay[]>
}>

/** What is written and not sent, and what is sent and not known to be taken: it outlives the page that shows it. */
export class DraftDesk {
  readonly #device: DeviceDrafts | undefined
  readonly #held = new Map<string, Held>()
  readonly #listeners = new Set<() => void>()

  constructor(device?: DeviceDrafts) {
    this.#device = device
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  readonly says = (account: string, session: string): DraftSays =>
    this.#held.get(keyOf(account, session))?.says ?? QUIET

  /** Shows the draft in a field: as soon as it is read, and before what was typed meanwhile. */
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

  sent(account: string, session: string, sent: SentWords): void {
    const held = this.#of(account, session)
    held.out.add(sent.acceptId)
    this.#say(held, { note: null, lost: [] })
    this.#put(account, session, { ...held.draft, sent: [...held.draft.sent, sent] })
  }

  resent(
    account: string,
    session: string,
    from: string,
    ids: Pick<SentWords, 'acceptId' | 'inputId'>,
  ): void {
    const held = this.#of(account, session)
    held.out.add(ids.acceptId)
    const sent = held.draft.sent.map(each => {
      const { why: _why, ...same } = each
      return each.acceptId === from ? { ...same, ...ids } : each
    })
    this.#put(account, session, { ...held.draft, sent })
  }

  answered(account: string, session: string, acceptId: string): void {
    this.#of(account, session).out.delete(acceptId)
  }

  taken(account: string, session: string, acceptId: string): void {
    this.#without(account, session, acceptId)
  }

  refused(account: string, session: string, acceptId: string, why: string): void {
    const { draft } = this.#of(account, session)
    if (draft.sent.every(each => each.acceptId !== acceptId || each.why === why)) return
    const sent = draft.sent.map(each => (each.acceptId === acceptId ? { ...each, why } : each))
    this.#put(account, session, { ...draft, sent })
  }

  /** It was asked after and is known not to be taken: one sent by this page is shown so where it was said. */
  notCommitted(account: string, session: string, acceptId: string, why: string): void {
    if (this.#of(account, session).fromBefore.has(acceptId))
      this.putBack(account, session, acceptId, { why: null })
    else this.refused(account, session, acceptId, why)
  }

  putBack(account: string, session: string, acceptId: string, { why, mention }: NotTaken): void {
    const held = this.#of(account, session)
    const back = this.#without(account, session, acceptId)
    if (back === undefined) return
    if (mention === undefined) this.#giveBack(held, [back], why)
    else {
      const given = marked(back, mention)
      this.#giveBack(held, [{ ...back, words: given.words }], given.why)
    }
    this.#save(account, session)
  }

  readonly outbox = (account: string): Outbox => ({
    sent: (...told) => this.sent(account, ...told),
    resent: (...told) => this.resent(account, ...told),
    answered: (...told) => this.answered(account, ...told),
    taken: (...told) => this.taken(account, ...told),
    refused: (...told) => this.refused(account, ...told),
    notCommitted: (...told) => this.notCommitted(account, ...told),
    putBack: (...told) => this.putBack(account, ...told),
    underWay: session => this.underWay(account, session),
  })

  async underWay(account: string, session: string): Promise<readonly UnderWay[]> {
    const held = this.#of(account, session)
    await held.reading
    return held.draft.sent.map(each => ({
      ...each,
      isOut: held.out.has(each.acceptId),
      isFromBefore: held.fromBefore.has(each.acceptId),
    }))
  }

  readonly allKept = async (): Promise<boolean> => {
    await Promise.all([...this.#held.values()].map(({ saving }) => saving))
    return [...this.#held.values()].every(({ draft, says }) => says.isKept || isEmpty(draft))
  }

  #of(account: string, session: string): Held {
    const key = keyOf(account, session)
    const known = this.#held.get(key)
    if (known !== undefined) return known
    const held: Held = {
      draft: EMPTY,
      standing: this.#device === undefined ? 'sealed' : 'reading',
      says: QUIET,
      field: null,
      out: new Set(),
      fromBefore: new Set(),
      reading: Promise.resolve(),
      saving: null,
      isDirty: false,
    }
    this.#held.set(key, held)
    if (this.#device !== undefined) held.reading = this.#read(account, session, held, this.#device)
    return held
  }

  async #read(account: string, session: string, held: Held, device: DeviceDrafts): Promise<void> {
    const found = await device.read(keyOf(account, session)).then(
      value => ({ value }),
      () => null,
    )
    held.standing = found === null ? 'sealed' : 'read'
    const kept = readDraft(found?.value)
    for (const { acceptId } of kept.sent) held.fromBefore.add(acceptId)
    const { words, attachments, sent, unfinished } = held.draft
    held.draft = {
      words: inFront(kept.words, words),
      attachments: [...kept.attachments, ...attachments],
      unfinished,
      sent: [...kept.sent.filter(({ why }) => why === undefined), ...sent],
    }
    this.#say(held, { lost: kept.unfinished })
    if (kept.words.text !== '' || kept.attachments.length > 0) held.field?.putBack(kept)
    const back = kept.sent.filter(({ why }) => why !== undefined)
    this.#giveBack(held, back, back.at(-1)?.why ?? null)
    if (held.standing === 'sealed') this.#say(held, { isKept: isEmpty(held.draft) })
    this.#save(account, session)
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

  #without(account: string, session: string, acceptId: string): SentWords | undefined {
    const held = this.#of(account, session)
    const gone = held.draft.sent.find(each => each.acceptId === acceptId)
    held.out.delete(acceptId)
    if (gone === undefined) return undefined
    const sent = held.draft.sent.filter(each => each !== gone)
    this.#put(account, session, { ...held.draft, sent })
    return gone
  }

  #put(account: string, session: string, draft: KeptDraft): void {
    this.#of(account, session).draft = draft
    this.#save(account, session)
  }

  #save(account: string, session: string): void {
    const held = this.#of(account, session)
    held.isDirty = true
    if (held.standing === 'reading') return
    if (this.#device === undefined || held.standing === 'sealed')
      return this.#say(held, { isKept: isEmpty(held.draft) })
    held.saving ??= this.#saveAll(keyOf(account, session), held, this.#device).finally(() => {
      held.saving = null
    })
  }

  async #saveAll(key: string, held: Held, device: DeviceDrafts): Promise<void> {
    await Promise.resolve()
    while (held.isDirty) {
      held.isDirty = false
      const { draft } = held
      const isKept = await (
        isEmpty(draft) ? device.remove([key]) : device.write(key, writtenDraft(draft), [])
      ).then(
        () => true,
        () => isEmpty(draft),
      )
      this.#say(held, { isKept })
    }
  }

  #say(held: Held, says: Partial<DraftSays>): void {
    const next = { ...held.says, ...says }
    if (JSON.stringify(next) === JSON.stringify(held.says)) return
    held.says = next
    for (const listener of Array.from(this.#listeners)) listener()
  }
}
