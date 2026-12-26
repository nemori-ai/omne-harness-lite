import { fragmentAfter, fragmentAt, placesAfter, type Fragment } from './mention-fragment.ts'
import {
  listedWith,
  narrowed,
  NOTHING_FOUND,
  pointedOfThing,
  type AtHand,
  type Listed,
  type MentionQuery,
  type Option,
  type Unattached,
} from './mention-list.ts'
import type { LocatedAnswer, MentionsAnswer } from './session-driver.ts'
import { NO_WORDS, type Pointed, type Words } from './words.ts'

/** What the finder does to the words it reads. `was`: what stood there when the person chose. */
export type MentionHands = Readonly<{
  point: (from: number, was: string, pointed: Pointed) => void
  rewrite: (from: number, to: number, text: string) => void
  version: (pointed: Pick<Pointed, 'source' | 'identity'>, version: string) => void
}>

export type MentionAround = Readonly<{
  find: (asked: Omit<MentionQuery, 'tenant' | 'session'>) => Promise<MentionsAnswer>
  locate: (at: Pick<Pointed, 'source' | 'identity'>) => Promise<LocatedAnswer>
  recent: () => readonly AtHand[]
  used: () => MentionQuery['used']
  attach: (target: Unattached['attach'], name: string) => Promise<boolean>
}>

export type MentionMenu = Readonly<{
  options: readonly Option[]
  selected: string | null
  note: string | null
  isBusy: boolean
}>
export type MentionKey = 'up' | 'down' | 'tab' | 'enter' | 'escape' | 'slash' | 'backspace'

type Level = Readonly<{ source: string; identity: string; text: string }>
type Shown = Readonly<{
  fragment: Fragment
  opening: string
  within: readonly Level[]
  listed: Listed
  asking: 'first' | 'on' | null
  roundsAlone: number
  selected: string | null
  isMoved: boolean
  trouble: string | null
  attaching: Option | null
}>

const MOST_ROUNDS = 5
const TROUBLE = '现在找不了能指的东西'
const MORE = '还有更多，往下走接着找'

const prefixOf = (within: readonly Level[]): string => within.map(({ text }) => text).join('')
const soughtIn = ({ fragment, within }: Shown): string =>
  fragment.words.slice(prefixOf(within).length)
const rowsOf = ({ listed }: Shown): readonly Option[] => [...listed.options, ...listed.unattached]
const isUnfinished = ({ listed: { on, late, gaps }, trouble }: Shown): boolean =>
  trouble !== null || on.size > 0 || late.size > 0 || gaps.size > 0

const NOT_CHOSEN = '还没有指给它：先用上下键移到要的那一个，不然发出去的只是这几个字'

function noteOf(shown: Shown): string | null {
  const { listed, asking, attaching, trouble } = shown
  if (attaching !== null) return `正在挂上「${attaching.thing.name}」…`
  if (trouble !== null) return trouble
  const isEmpty = rowsOf(shown).length === 0
  if (isEmpty && asking !== null) return '正在找…'
  const isOnlyUnattached =
    asking === null && listed.options.length === 0 && listed.unattached.length > 0
  const said = [
    ...(isOnlyUnattached && shown.selected === null ? [NOT_CHOSEN] : []),
    ...(listed.on.size > 0 ? [MORE] : []),
    ...new Set([...listed.gaps.values()].flat()),
  ]
  if (said.length > 0) return said.join('；')
  return isEmpty ? '没有找到' : null
}

/** Finds what a person points at after an `@`, as they type it: it takes keys only while its list is open. */
export class MentionFinder {
  readonly #around: MentionAround
  readonly #hands: MentionHands
  readonly #listeners = new Set<() => void>()
  #words: Words = NO_WORDS
  #caret = 0
  #isComposing = false
  #dismissed: readonly number[] = []
  #shown: Shown | null = null
  #menu: MentionMenu | null = null
  #asked = 0
  #sought = 0
  #whenComposed: (() => void) | null = null

  constructor(around: MentionAround, hands: MentionHands) {
    this.#around = around
    this.#hands = hands
  }

  readonly read = (): MentionMenu | null => this.#menu

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  input(words: Words, caret: number, isTyped: boolean): void {
    const before = this.#words.text
    this.#dismissed = placesAfter(this.#dismissed, before, words.text)
    this.#words = words
    this.#caret = caret
    if (this.#shown?.attaching != null) this.#follow(this.#shown, before)
    else if (!this.#isComposing) this.#look(isTyped)
  }

  composing(on: boolean): void {
    const wasOn = this.#isComposing
    this.#isComposing = on
    if (!wasOn || on) return
    const late = this.#whenComposed
    this.#whenComposed = null
    if (late !== null) late()
    else if (this.#shown?.attaching == null) this.#look(true)
  }

  /** Whether the key was for the list; then it does nothing else. */
  key(key: MentionKey): boolean {
    const shown = this.#shown
    if (shown === null || this.#isComposing) return false
    if (shown.attaching !== null) return key !== 'escape' || this.#dismiss(shown)
    switch (key) {
      case 'escape':
        return this.#dismiss(shown)
      case 'up':
        return this.#move(shown, -1)
      case 'down':
        return this.#move(shown, 1)
      case 'enter':
        return this.#enter(shown)
      case 'tab':
        return this.#tab(shown)
      case 'slash':
        return this.#stepIn(shown, this.#named(shown))
      case 'backspace':
        return this.#stepOut(shown)
    }
  }

  take(id: string): void {
    const option = this.#shown === null ? undefined : rowsOf(this.#shown).find(o => o.id === id)
    if (this.#shown !== null && option !== undefined) this.#choose(this.#shown, option)
  }

  close(): void {
    this.#put(null)
    this.#listeners.clear()
  }

  #look(isTyped: boolean): void {
    const before = this.#shown
    const fragment = fragmentAt(this.#words, this.#caret)
    if (fragment === null || this.#dismissed.includes(fragment.from)) return this.#put(null)
    if (before !== null && before.fragment.from === fragment.from)
      return this.#retype(before, fragment)
    if (!isTyped) return this.#put(null)
    const opened: Shown = {
      fragment,
      opening: crypto.randomUUID(),
      within: [],
      listed: NOTHING_FOUND,
      asking: null,
      roundsAlone: 0,
      selected: null,
      isMoved: false,
      trouble: null,
      attaching: null,
    }
    void this.#ask(opened, 'first')
  }

  #retype(before: Shown, fragment: Fragment): void {
    if (before.fragment.words === fragment.words) return
    const within = before.within.filter((_, at, all) =>
      fragment.words.startsWith(prefixOf(all.slice(0, at + 1))),
    )
    const next = { ...before, fragment, within, isMoved: false, roundsAlone: 0 }
    const isNarrower =
      within.length === before.within.length && soughtIn(next).startsWith(soughtIn(before))
    const listed = isNarrower ? narrowed(before.listed, soughtIn(next)) : NOTHING_FOUND
    if (
      /\s/u.test(fragment.words) &&
      listed.options.length === 0 &&
      before.asking === null &&
      before.listed.late.size === 0
    )
      return this.#put(null)
    void this.#ask({ ...next, listed, selected: listed.options[0]?.id ?? null }, 'first')
  }

  async #ask(shown: Shown, asking: 'first' | 'on'): Promise<void> {
    this.#asked += 1
    if (asking === 'first') this.#sought += 1
    const [mine, sought] = [this.#asked, this.#sought]
    this.#put({ ...shown, asking, trouble: null })
    const on = [...shown.listed.on].map(([source, after]) => ({ source, after }))
    const { answer, recent } = await this.#find(shown, asking === 'on' ? on : null)
    const now = this.#shown
    if (mine !== this.#asked || now === null) return
    if (answer.outcome !== 'succeeded') return this.#settle({ ...now, trouble: TROUBLE })
    const before = asking === 'on' ? now.listed : NOTHING_FOUND
    this.#settle({ ...now, listed: listedWith(before, answer.body, recent) })
    if (asking === 'first') void this.#awaitLate(sought)
  }

  async #find(shown: Shown, from: MentionQuery['from'] | null) {
    const { opening, within } = shown
    const level = within.at(-1)
    const recent = this.#around.recent()
    const answer = await this.#around.find({
      opening,
      words: soughtIn(shown),
      ...(level === undefined
        ? {}
        : { within: { source: level.source, identity: level.identity } }),
      ...(from == null ? {} : { from }),
      recent,
      used: this.#around.used(),
    })
    return { answer, recent }
  }

  /** A slow source is asked beside the others, for as long as this is what is looked for. */
  async #awaitLate(sought: number): Promise<void> {
    for (;;) {
      const shown = this.#shown
      if (sought !== this.#sought || shown === null || shown.listed.late.size === 0) return
      const late = [...shown.listed.late].map(source => ({ source, after: null }))
      const { answer, recent } = await this.#find(shown, late)
      const now = this.#shown
      if (sought !== this.#sought || now === null) return
      if (answer.outcome !== 'succeeded') return this.#put({ ...now, trouble: TROUBLE })
      this.#choice({ ...now, listed: listedWith(now.listed, answer.body, recent) })
    }
  }

  /** Nothing is chosen for the person but the first row of what is attached, until they move. */
  #settle(shown: Shown): void {
    const { options, on } = shown.listed
    const next = { ...shown, asking: null, roundsAlone: shown.roundsAlone + 1 }
    const isMoreToCome = options.length === 0 && on.size > 0
    if (next.trouble === null && isMoreToCome && next.roundsAlone < MOST_ROUNDS)
      return void this.#ask(next, 'on')
    this.#choice(next)
  }

  #choice(shown: Shown): void {
    const { options, late } = shown.listed
    const isStill = shown.isMoved && rowsOf(shown).some(({ id }) => id === shown.selected)
    const isDone = shown.asking === null && late.size === 0
    const isForgone = /\s/u.test(shown.fragment.words) && options.length === 0 && isDone
    this.#put(
      isForgone
        ? null
        : { ...shown, selected: isStill ? shown.selected : (options[0]?.id ?? null) },
    )
  }

  #dismiss(shown: Shown): true {
    this.#dismissed = [...this.#dismissed, shown.fragment.from]
    this.#put(null)
    return true
  }

  #move(shown: Shown, by: 1 | -1): boolean {
    const rows = rowsOf(shown)
    const at = rows.findIndex(({ id }) => id === shown.selected)
    const isAtEnd = by === 1 && at === rows.length - 1
    if (isAtEnd && shown.listed.on.size > 0) {
      if (shown.asking === null) void this.#ask({ ...shown, isMoved: rows.length > 0 }, 'on')
      return true
    }
    if (rows.length === 0) return shown.asking !== null || shown.listed.late.size > 0
    const next = at === -1 && by === -1 ? rows.length - 1 : (at + by + rows.length) % rows.length
    this.#put({ ...shown, selected: rows[next]?.id ?? null, isMoved: true })
    return true
  }

  #enter(shown: Shown): boolean {
    const option = this.#selected(shown)
    if (option !== undefined) return this.#choose(shown, option)
    return shown.asking !== null || isUnfinished(shown)
  }

  #tab(shown: Shown): boolean {
    const option = this.#selected(shown)
    if (option === undefined) return shown.asking !== null
    return this.#stepIn(shown, option) || this.#choose(shown, option)
  }

  #selected(shown: Shown): Option | undefined {
    return rowsOf(shown).find(({ id }) => id === shown.selected)
  }

  #named(shown: Shown): Option | undefined {
    const sought = soughtIn(shown).toLowerCase()
    const isNamed = ({ thing }: Option) => thing.opens && thing.name.toLowerCase() === sought
    const selected = this.#selected(shown)
    return selected !== undefined && isNamed(selected)
      ? selected
      : shown.listed.options.find(isNamed)
  }

  #stepIn(shown: Shown, option: Option | undefined): boolean {
    if (option === undefined || option.attach !== null || !option.thing.opens) return false
    const { source, identity, name } = option.thing
    this.#stand(shown, [...shown.within, { source, identity, text: `${name}/` }])
    return true
  }

  #stepOut(shown: Shown): boolean {
    if (shown.within.length === 0 || soughtIn(shown) !== '') return false
    this.#stand(shown, shown.within.slice(0, -1))
    return true
  }

  #stand(shown: Shown, within: readonly Level[]): void {
    const { from, to } = shown.fragment
    const words = prefixOf(within)
    const fragment = { from, to: from + 1 + words.length, words }
    const next = { ...shown, fragment, within, listed: NOTHING_FOUND, selected: null }
    void this.#ask({ ...next, isMoved: false, roundsAlone: 0 }, 'first')
    this.#hands.rewrite(from + 1, to, words)
  }

  #choose(shown: Shown, option: Option): true {
    if (option.attach === null) this.#point(shown.fragment, option)
    else void this.#attach({ ...shown, attaching: option }, option.attach)
    return true
  }

  /** What is being attached goes where its `@` stands by then; with the `@` gone, the person thought better of it. */
  #follow(shown: Shown, before: string): void {
    const name = shown.attaching?.thing.name ?? ''
    const fragment = fragmentAfter(shown.fragment, before, this.#words.text, name)
    this.#put(fragment === null ? null : { ...shown, fragment })
  }

  async #attach(shown: Shown, target: Unattached['attach']): Promise<void> {
    const { attaching } = shown
    if (attaching === null) return
    this.#put(shown)
    const isAttached = await this.#around.attach(target, attaching.thing.name)
    const land = (): void => {
      const now = this.#shown
      if (now === null || now.attaching !== attaching || now.opening !== shown.opening) return
      if (isAttached) this.#point(now.fragment, attaching)
      else this.#put(null)
    }
    if (this.#isComposing) this.#whenComposed = land
    else land()
  }

  #point({ from, to }: Fragment, { thing }: Option): void {
    const was = this.#words.text.slice(from, to)
    this.#put(null)
    this.#hands.point(from, was, pointedOfThing(thing))
    if (thing.version === null && !thing.opens) void this.#version(thing)
  }

  async #version({ source, identity }: Option['thing']): Promise<void> {
    const answer = await this.#around.locate({ source, identity })
    const version = answer.outcome === 'succeeded' ? answer.body.thing?.version : null
    if (version != null) this.#hands.version({ source, identity }, version)
  }

  #put(shown: Shown | null): void {
    if (shown === null) {
      this.#asked += 1
      this.#sought += 1
    }
    if (shown === null && this.#shown === null) return
    this.#shown = shown
    this.#menu =
      shown === null
        ? null
        : {
            options: rowsOf(shown),
            selected: shown.selected,
            note: noteOf(shown),
            isBusy: shown.asking !== null || shown.listed.late.size > 0,
          }
    for (const listener of Array.from(this.#listeners)) listener()
  }
}
