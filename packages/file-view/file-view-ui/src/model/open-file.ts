import {
  contentOf,
  openedFile,
  putFile,
  reopened,
  shownContent,
  stepDraft,
  chooseSide,
  storedDraft,
  wayToKeep,
  type DraftEvent,
  type DraftStep,
  type DraftTodo,
  type ElsewhereAnswer,
  type FileContent,
  type FileDraft,
  type FileSource,
  type FileVersion,
  type LookAnswer,
  type SetAside,
  type SourceNews,
} from '@omne-harness/file-view-contract'
import type { DraftShelf } from './draft-shelf.ts'
import { tooLargeNow } from './way-words.ts'
import { readVersion, type WholeFile } from './whole-file.ts'

export type Surface = Readonly<{
  /** `isOwn`: the person asked for it. */
  show: (to: FileContent, isOwn: boolean) => void
  pointTo: (overlap: number) => void
}>

/** `none`: this source has no other draft. `unreadable`: another version of this program left one here. */
export type OtherDraft =
  | Readonly<{ kind: 'none' | 'unreadable' }>
  /** The file moved to where a draft of it was already: `where` is the place of the other one. */
  | Readonly<{ kind: 'here' | 'there'; where: string }>
  | Readonly<{ kind: 'put-there'; where: string }>

export type Elsewhere = Readonly<{ isAsking: boolean; failure: string | null }>

export type OpenedFile = Readonly<{
  kind: 'open'
  state: FileDraft
  failure: string | null
  other: OtherDraft
  elsewhere: Elsewhere
  isTypedElsewhere: boolean
}>

export type FileOnShow = Readonly<{
  source: FileSource
  content: Readonly<{ kind: 'opening' }> | Readonly<{ kind: 'failed'; reason: string }> | OpenedFile
}>

export type OpenFileGiven = Readonly<{
  source: FileSource
  shelf: DraftShelf
  mostWrites: () => number
  maxBytes: number
  moved: (to: FileSource) => void
}>

const OPENING = { kind: 'opening' } as const
const GONE = '这份内容不在了'
const NOT_ASKING: Elsewhere = { isAsking: false, failure: null }
const LONGEST_WAIT_MS = 30_000
const CATCHING_UP_MS = 10_000

const waitBefore = (times: number): number =>
  times === 0 ? 0 : Math.min(LONGEST_WAIT_MS, 1000 * 2 ** (times - 1))

/** One open file: what it holds, its draft, and everything that has to be asked of its source for them. */
export class OpenFile {
  readonly #shelf: DraftShelf
  readonly #mostWrites: OpenFileGiven['mostWrites']
  readonly #moved: OpenFileGiven['moved']
  readonly #maxBytes: number
  readonly #listeners = new Set<() => void>()
  #shown: FileOnShow
  #surface: Surface | null = null
  /** Of the time between a start and a stop: an answer that comes for an earlier one is of no use. */
  #life: object | null = null
  #unwatch: () => void = () => undefined
  #letGo: () => void = () => undefined
  #leaveShelf: () => void = () => undefined
  #isWanted = false
  #isReading = false
  #isShutOut = false
  #hasNews = false
  #hasDraftNews = false
  #lastLook = 0
  #lastAsk: object | null = null
  #asking: ReturnType<typeof setTimeout> | undefined

  constructor({ source, shelf, mostWrites, maxBytes, moved }: OpenFileGiven) {
    this.#shown = { source, content: OPENING }
    this.#shelf = shelf
    this.#mostWrites = mostWrites
    this.#moved = moved
    this.#maxBytes = maxBytes
  }

  readonly read = (): FileOnShow => this.#shown

  readonly watch = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  start(): () => void {
    const life = {}
    this.#life = life
    this.#isReading = false
    this.#follow(this.#shown.source)
    this.#leaveShelf = this.#shelf.watch(this.#followHolder)
    const { content } = this.#shown
    if (content.kind === 'open') this.#resume(content.state)
    else if (this.#isWanted) void this.#open()
    return () => {
      if (this.#life !== life) return
      this.#life = null
      this.#unwatch()
      this.#letGo()
      this.#leaveShelf()
      this.#shelf.leave(this.#shown.source.identity, this)
      clearTimeout(this.#asking)
    }
  }

  want(isWanted: boolean): void {
    this.#isWanted = isWanted
    if (isWanted && this.#life !== null && this.#shown.content.kind !== 'open') void this.#open()
  }

  rest(): void {
    const { source, content } = this.#shown
    if (content.kind !== 'open' || content.state.kind !== 'clean') return
    this.#isWanted = false
    this.#show({ source, content: OPENING })
  }

  readonly mergeByLines = (mergesByLines: boolean): void => {
    const { content } = this.#shown
    if (content.kind === 'open' && content.state.mergesByLines !== mergesByLines)
      this.#step({ kind: 'drawn', mergesByLines })
  }

  attach(surface: Surface): () => void {
    this.#surface = surface
    return () => {
      if (this.#surface === surface) this.#surface = null
    }
  }

  readonly type = (draft: FileContent): void => this.#step({ kind: 'typed', draft })
  readonly compose = (isComposing: boolean): void => this.#step({ kind: 'composing', isComposing })
  readonly discard = (): void => this.#step({ kind: 'discard' }, true)
  readonly putBack = (id: number): void => this.#step({ kind: 'put-back', id }, true)
  readonly letBe = (): void => this.#step({ kind: 'let-be' })
  readonly save = (): void => {
    const { source, content } = this.#shown
    if (content.kind !== 'open') return
    const way = wayToKeep(content.state, source)
    if (way === 'elsewhere') return void this.saveElsewhere()
    const { access } = source.facts()
    if (way !== 'save' || access.kind !== 'writable') return
    this.#step({ kind: 'press', press: access.newSave(), mostWrites: this.#mostWrites() })
  }

  readonly readAside = async (aside: SetAside): Promise<FileContent | null> => {
    const { access } = this.#shown.source.facts()
    if (access.kind !== 'writable') return null
    const answer = await access.readAside(aside).catch(() => null)
    return answer?.kind === 'read' ? contentOf(answer.bytes) : null
  }

  readonly pointTo = (overlap: number): void => this.#surface?.pointTo(overlap)

  readonly choose = (id: number, side: 'draft' | 'now'): void => {
    const { content } = this.#shown
    if (content.kind !== 'open' || content.state.kind !== 'overlapping') return
    this.#take(chooseSide(content.state, id, side), true)
  }

  readonly saveElsewhere = async (): Promise<void> => {
    const { source, content } = this.#shown
    const life = this.#life
    if (source.saveElsewhere === undefined || content.kind !== 'open') return
    if (content.elsewhere.isAsking) return
    this.#set({ elsewhere: { isAsking: true, failure: null } })
    const put = shownContent(content.state)
    const answer = await source
      .saveElsewhere(put)
      .catch(() => ({ kind: 'not-saved', reason: '没有等到答复，不知道存上没有' }) as const)
    if (this.#life !== life) return
    if (answer.kind === 'saved') return this.#settleAt(answer, put)
    const failure = answer.kind === 'not-saved' ? answer.reason : null
    this.#set({ elsewhere: { isAsking: false, failure } })
  }

  readonly giveUpUnreadable = async (): Promise<void> => {
    const isGivenUp = await this.#shelf.giveUp(this.#shown.source.identity).then(
      () => true,
      () => false,
    )
    if (isGivenUp) this.#set({ other: { kind: 'none' } })
  }

  #show(shown: FileOnShow): void {
    this.#shown = shown
    for (const listener of this.#listeners) listener()
  }

  #set(changed: Partial<Omit<OpenedFile, 'kind'>>): void {
    const { source, content } = this.#shown
    if (content.kind === 'open') this.#show({ source, content: { ...content, ...changed } })
  }

  #follow(source: FileSource): void {
    this.#unwatch()
    this.#letGo()
    this.#unwatch = source.watch(news => this.#hear(news))
    this.#letGo = this.#shelf.hold(source.identity)
  }

  #hear(news: SourceNews): void {
    if (news.kind === 'moved') return void this.#moveTo(news.to)
    const { content } = this.#shown
    this.#hasNews = true
    if (content.kind === 'open')
      this.#step({ kind: 'heard', ...(news.by !== undefined && { by: news.by }) })
    else if (this.#isWanted) void this.#open()
  }

  #resume(state: FileDraft): void {
    const stored = storedDraft(state)
    const step = stored === null ? null : reopened(stored, state.mergesByLines)
    if (step === null) this.#step({ kind: 'heard' })
    else this.#take(step, false)
  }

  readonly #followHolder = (): void => {
    const { source, content } = this.#shown
    this.#hasDraftNews = true
    if (this.#isShutOut && !this.#shelf.isElsewhere(source.identity, this)) {
      this.#isShutOut = false
      if (this.#isWanted) void this.#open()
    }
    if (content.kind !== 'open') return
    const { other } = content
    const left = this.#shelf.leftBehind(source.identity)
    if (other.kind === 'there' ? other.where !== left : other.kind === 'none' && left !== undefined)
      this.#set({ other: this.#leftBehind(source) })
    const isTypedElsewhere = this.#shelf.isElsewhere(source.identity, this)
    if (isTypedElsewhere) this.#set({ isTypedElsewhere })
    else if (content.isTypedElsewhere) void this.#goOnHere(source)
  }

  async #goOnHere(source: FileSource): Promise<void> {
    const life = this.#life
    const kept = await this.#shelf.find(source.identity)
    const { content } = this.#shown
    if (this.#life !== life || this.#shown.source !== source || content.kind !== 'open') return
    if (!content.isTypedElsewhere || this.#shelf.isElsewhere(source.identity, this)) return
    this.#set({ isTypedElsewhere: false })
    const step = this.#reopened(source, kept, content.state.mergesByLines)
    if (step === null) return
    this.#begin(source, step, content)
    this.#surface?.show(shownContent(step.state), false)
  }

  #reopened({ identity }: FileSource, kept: unknown, mergesByLines: boolean): DraftStep | null {
    const step = reopened(kept, mergesByLines)
    if (step !== null) this.#shelf.take(identity, this)
    return step
  }

  async #open(): Promise<void> {
    if (this.#isReading) return
    const life = this.#life
    this.#isReading = true
    this.#hasDraftNews = false
    const { source } = this.#shown
    const found = await this.#shelf.find(source.identity)
    if (this.#life !== life) return
    const kept = this.#shelf.isElsewhere(source.identity, this) ? undefined : found
    const step = kept === undefined ? null : this.#reopened(source, kept, true)
    const isUnreadable = kept !== undefined && step === null
    if (isUnreadable) this.#shelf.seal(source.identity)
    const first = step ?? (await this.#readFirst(source, life))
    if (this.#life !== life || this.#shown.source !== source) return
    this.#isReading = false
    if (step === null && this.#hasDraftNews) return this.#open()
    if ('reason' in first)
      return this.#show({ source, content: { kind: 'failed', reason: first.reason } })
    this.#begin(source, first, {
      other: isUnreadable ? { kind: 'unreadable' } : this.#leftBehind(source),
    })
  }

  #leftBehind({ identity }: FileSource): OtherDraft {
    const where = this.#shelf.leftBehind(identity)
    return where === undefined ? { kind: 'none' } : { kind: 'there', where }
  }

  async #readFirst(
    source: FileSource,
    life: object | null,
  ): Promise<DraftStep | Readonly<{ reason: string }>> {
    for (;;) {
      this.#hasNews = false
      const { version, bytes } = source.facts()
      if (bytes > this.#maxBytes) {
        this.#isShutOut = this.#shelf.isElsewhere(source.identity, this)
        return { reason: `${this.#isShutOut ? '正在另一处改着。' : ''}${tooLargeNow(bytes)}` }
      }
      const answer = await wholeOf(source, version)
      if (answer.kind === 'read')
        return { state: openedFile(versionRead(answer.bytes, version), true), todo: [] }
      const isStale = this.#hasNews || source.facts().version !== version
      if (this.#life !== life || this.#shown.source !== source || !isStale)
        return { reason: answer.kind === 'gone' ? GONE : answer.reason }
    }
  }

  #begin(source: FileSource, step: DraftStep, { other }: Pick<OpenedFile, 'other'>): void {
    const isTypedElsewhere = this.#shelf.isElsewhere(source.identity, this)
    const content = { kind: 'open', state: step.state, failure: null, other } as const
    this.#show({ source, content: { ...content, elsewhere: NOT_ASKING, isTypedElsewhere } })
    this.#take(step, false)
    if (source.facts().version !== step.state.read.version && step.todo.length === 0)
      this.#step({ kind: 'heard' })
  }

  async #moveTo(to: FileSource): Promise<void> {
    const life = this.#life
    const kept = await this.#shelf.find(to.identity)
    if (this.#life !== life) return
    const { source, content } = this.#shown
    if (content.kind !== 'open') {
      this.#replace(to)
      this.#show({ source: to, content: OPENING })
      this.#isReading = false
      if (this.#isWanted) void this.#open()
      return
    }
    const { state } = content
    const stored = storedDraft(state)
    if (stored !== null && kept !== undefined) {
      this.#leaveHere(source, to)
      this.#set({ other: { kind: 'here', where: to.facts().origin } })
      return this.#step({ kind: 'heard' })
    }
    const left = stored ?? (this.#shelf.isElsewhere(to.identity, this) ? undefined : kept)
    const step = left === undefined ? null : this.#reopened(to, left, state.mergesByLines)
    const next = step ?? { state, todo: [] }
    this.#replace(to)
    this.#carry(source, to, next)
    this.#begin(to, next, { other: { kind: 'none' } })
    if (step !== null) this.#surface?.show(shownContent(step.state), false)
  }

  #leaveHere({ identity, facts }: FileSource, to: FileSource): void {
    this.#shelf.leaveBehind(to.identity, { identity, where: facts().origin })
  }

  async #settleAt(
    { source: to, version }: Extract<ElsewhereAnswer, { kind: 'saved' }>,
    put: FileContent,
  ): Promise<void> {
    const life = this.#life
    const isOwn = this.#shelf.has(to.identity, this)
    const kept = isOwn ? undefined : await this.#shelf.find(to.identity)
    const { source, content } = this.#shown
    if (this.#life !== life || content.kind !== 'open') return
    if (kept !== undefined) {
      this.#leaveHere(source, to)
      return this.#set({
        other: { kind: 'put-there', where: to.facts().origin },
        elsewhere: NOT_ASKING,
      })
    }
    const draft = shownContent(content.state)
    const next = stepDraft(putFile({ content: put, version }), { kind: 'typed', draft })
    this.#replace(to)
    this.#carry(source, to, next)
    this.#begin(to, next, { other: { kind: 'none' } })
  }

  #replace(to: FileSource): void {
    this.#follow(to)
    this.#shown = { ...this.#shown, source: to }
    this.#moved(to)
  }

  #step(event: DraftEvent, isOwn = false): void {
    const { content } = this.#shown
    if (content.kind === 'open') this.#take(stepDraft(content.state, event), isOwn)
  }

  #take({ state, todo }: DraftStep, isOwn: boolean): void {
    const { source } = this.#shown
    if (this.#life === null) return
    const draft = storedDraft(state)
    if (draft !== null && !this.#shelf.take(source.identity, this)) return
    this.#set({ state })
    if (draft === null) this.#putAway(source)
    else this.#shelf.keep(source.identity, draft)
    for (const each of todo) this.#do(each, isOwn)
  }

  /** What was typed goes along to where the file is now, or goes away when nothing of it is left. */
  #carry(from: FileSource, to: FileSource, { state }: DraftStep): void {
    const draft = storedDraft(state)
    const isMine = this.#shelf.has(from.identity, this)
    if (draft === null || !isMine || !this.#shelf.take(to.identity, this))
      return this.#putAway(from)
    this.#shelf.move(from.identity, to.identity, draft)
    this.#shelf.leave(from.identity, this)
  }

  #putAway({ identity }: FileSource): void {
    if (!this.#shelf.has(identity, this)) return
    this.#shelf.keep(identity, null)
    this.#shelf.leave(identity, this)
  }

  #do(todo: DraftTodo, isOwn: boolean): void {
    const { source } = this.#shown
    switch (todo.kind) {
      case 'show':
        return this.#surface?.show(todo.to, isOwn)
      case 'point-to':
        return this.#surface?.pointTo(todo.overlap)
      case 'look':
        this.#lastLook = todo.ticket
        return void this.#look(source, todo)
      case 'merge':
        return this.#answer(
          source.merge?.(todo.request) ?? NO_MERGE,
          { kind: 'unmerged', reason: '' },
          answer => ({ kind: 'merged', ticket: todo.ticket, answer }),
        )
      case 'save': {
        const { access } = source.facts()
        return this.#answer(
          access.kind === 'writable'
            ? access.save(todo.request)
            : Promise.resolve({ kind: 'refused', reason: access.reason } as const),
          { kind: 'unknown' },
          answer => ({ kind: 'answered', id: todo.request.id, answer }),
        )
      }
      case 'read-aside':
        return this.#answer(this.readAside(todo.aside), null, content => ({
          kind: 'aside-read',
          ticket: todo.ticket,
          content,
        }))
      case 'ask':
        return this.#ask(todo.id, todo.times)
    }
  }

  #answer<T>(asked: Promise<T>, lost: T, event: (answer: T) => DraftEvent): void {
    const life = this.#life
    const hear = (answer: T): void => {
      if (this.#life === life) this.#step(event(answer))
    }
    asked.then(hear, () => hear(lost))
  }

  async #look(
    source: FileSource,
    { ticket, met }: Extract<DraftTodo, { kind: 'look' }>,
  ): Promise<void> {
    const life = this.#life
    if (met !== null) await this.#caughtUp(source)
    const answer = await this.#lookAt(source)
    if (this.#life !== life || this.#shown.source !== source) return
    if (this.#lastLook === ticket)
      this.#set({ failure: answer.kind === 'unreadable' ? answer.reason : null })
    this.#step({ kind: 'looked', ticket, answer })
  }

  async #caughtUp(source: FileSource): Promise<void> {
    const { content } = this.#shown
    const known = content.kind === 'open' ? content.state.read.version : null
    const isBehind = (): boolean => {
      const { version, doubt } = source.facts()
      return version === known && doubt === undefined
    }
    if (!isBehind()) return
    await new Promise<void>(resolve => {
      const done = (): void => {
        clearTimeout(waiting)
        stop()
        resolve()
      }
      const stop = source.watch(() => {
        if (!isBehind()) done()
      })
      const waiting = setTimeout(done, CATCHING_UP_MS)
    })
  }

  async #lookAt(source: FileSource): Promise<LookAnswer> {
    const { content } = this.#shown
    if (content.kind !== 'open' || content.other.kind === 'here') return { kind: 'gone' }
    const { version, doubt, bytes } = source.facts()
    if (version === content.state.read.version) {
      const isThere = doubt === undefined || (await isFound(source))
      return isThere ? { kind: 'found', now: content.state.read } : { kind: 'gone' }
    }
    if (bytes > this.#maxBytes)
      return { kind: 'found', now: { content: new Uint8Array(), version, isTooLarge: true } }
    const answer = await wholeOf(source, version)
    return answer.kind === 'read'
      ? { kind: 'found', now: versionRead(answer.bytes, version) }
      : answer
  }

  /** Asks what became of a save, one question at a time. A source that takes no more saves is asked once it says more. */
  #ask(id: string, times: number): void {
    const [life, ask] = [this.#life, {}]
    this.#lastAsk = ask
    clearTimeout(this.#asking)
    this.#asking = setTimeout(() => {
      const { access } = this.#shown.source.facts()
      if (access.kind !== 'writable') return
      const hear = (outcome: Awaited<ReturnType<typeof access.outcomeOf>>): void => {
        if (this.#life === life && this.#lastAsk === ask)
          this.#step({ kind: 'outcome', id, outcome })
      }
      access.outcomeOf(id).then(hear, () => hear({ kind: 'no-word' }))
    }, waitBefore(times))
  }
}

const NO_MERGE = Promise.resolve({ kind: 'unmerged', reason: '' } as const)

const versionRead = (bytes: Uint8Array, version: string): FileVersion => ({
  content: contentOf(bytes),
  version,
})

const wholeOf = (source: FileSource, version: string): Promise<WholeFile> =>
  readVersion(source, version).catch(() => ({ kind: 'unreadable', reason: '文件无法解码。' }))

const isFound = (source: FileSource): Promise<boolean> =>
  source.read({ from: 0, to: Math.min(1, source.facts().bytes) }).then(
    ({ kind }) => kind !== 'gone',
    () => true,
  )
