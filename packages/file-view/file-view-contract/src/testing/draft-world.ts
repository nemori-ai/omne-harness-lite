import {
  chooseSide,
  openedFile,
  reopened,
  shownContent,
  stepDraft,
  textEdits,
  storedDraft,
  type DraftEvent,
  type DraftStep,
  type DraftTodo,
  type FileDraft,
  type MergeAnswer,
  type MergeRequest,
  type SaveAnswer,
  type SaveOutcome,
  type SaveRequest,
  type SetAside,
  type SettledSave,
  type TextEdit,
} from '../index.ts'
import { endOf, linesOf } from '../lines.ts'
import type { StepDraft } from './broken-steps.ts'

export type WorldRules = Readonly<{
  merge: (request: MergeRequest) => MergeAnswer | Promise<MergeAnswer>
  isConditional: boolean
  isApart?: boolean
  step?: StepDraft
}>

const versionOf = (text: string) => `v:${text}`
const pressOf = (id: string) => id.slice(0, id.lastIndexOf('/'))

type Wire = Readonly<{ request: SaveRequest }>
/** What the source tells of a save by. `nothing`: it stopped after the write and before the record of it. */
export type SourceMemory = 'all' | 'record' | 'nothing'
type Asked = Exclude<DraftTodo, { kind: 'show' | 'point-to' | 'save' }>

/** One file in one window, others that write it, and a wire where things get lost. Every line anyone writes is written
 * once, so that a line can be followed. */
export class DraftWorld {
  disk: string
  view: string
  state: FileDraft
  wire: Wire[] = []
  replies: { id: string; answer: SaveAnswer }[] = []
  todo: Asked[] = []
  owed = new Set<string>()
  seen: Set<string>
  unseen: { line: string; aside: string | null }[] = []
  told = new Set<string>()
  asked = 0
  private readonly rules: WorldRules
  private readonly outcomes = new Map<string, SettledSave>()
  private readonly aside = new Map<string, string>()
  private readonly refused = new Set<string>()
  private readonly turnedAway = new Map<string, string>()
  private count = 0

  constructor(text: string, rules: WorldRules) {
    this.rules = rules
    this.disk = text
    this.view = text
    this.seen = new Set(linesOf(text))
    this.state = openedFile({ content: text, version: versionOf(text) }, true)
  }

  private fresh(who: string): string {
    this.count += 1
    return `${who}${this.count}\n`
  }

  private edited(text: string, who: string, at: number, removes: number, adds: number): string {
    const lines = [...linesOf(text)]
    const line = lines.indexOf('=\n')
    const [from, end] = this.rules.isApart
      ? who === 'mine'
        ? [0, line]
        : [line + 1, lines.length]
      : [0, lines.length]
    const start = from + (at % (end - from + 1))
    const put = Array.from({ length: adds }, () => this.fresh(who))
    lines.splice(start, Math.min(removes, end - start), ...put)
    return lines.join('')
  }

  write(at: number, removes: number, adds: number): void {
    this.disk = this.edited(this.disk, 'other', at, removes, adds)
  }

  type(at: number, removes: number, adds: number): void {
    const before = this.view
    this.view = this.edited(before, 'mine', at, removes, adds)
    const left = new Set(linesOf(this.view))
    for (const line of linesOf(before)) if (!left.has(line)) this.owed.delete(line)
    for (const line of left)
      if (line.startsWith('mine') && !linesOf(before).includes(line)) this.owed.add(line)
    this.step({ kind: 'typed', draft: this.view })
  }

  step(event: DraftEvent): void {
    const isByPerson = ['typed', 'discard', 'put-back', 'composing'].includes(event.kind)
    const isHeld = this.state.isComposing && !isByPerson
    const next = (this.rules.step ?? stepDraft)(this.state, event)
    if (isHeld && next.todo.some(({ kind }) => kind === 'show'))
      throw new Error(`the draft moved under a character being composed, by ${event.kind}`)
    this.follow(next)
  }

  press(mostWrites: number): void {
    this.step({ kind: 'press', press: this.fresh('press'), mostWrites })
  }

  discard(): void {
    this.owed.clear()
    this.step({ kind: 'discard' })
  }

  putBack(at: number): void {
    const { lost } = this.state.notes
    const picked = lost[at % Math.max(1, lost.length)]
    if (picked === undefined) return
    for (const line of linesOf(this.view).slice(picked.draft.start, endOf(picked.draft)))
      this.owed.delete(line)
    this.step({ kind: 'put-back', id: picked.id })
  }

  async go(at: number, memory: SourceMemory): Promise<void> {
    const { todo, wire, replies } = this
    const under = at % Math.max(1, todo.length + wire.length + replies.length)
    if (under < todo.length) return this.work(under, memory)
    if (under < todo.length + wire.length)
      return memory === 'nothing'
        ? this.rename(under - todo.length)
        : this.serve(under - todo.length, memory === 'record')
    return this.hear(under - todo.length - wire.length)
  }

  choose(at: number, side: 'draft' | 'now'): void {
    const { state } = this
    if (state.kind !== 'overlapping') return
    const { overlaps } = state
    if (overlaps.kind === 'whole') throw new Error('these texts merge by lines')
    const place = overlaps.places[at % overlaps.places.length]
    if (place === undefined) return
    const now = linesOf(state.read.content as string).slice(place.now.start, endOf(place.now))
    for (const line of now) this.seen.add(line)
    if (side === 'now')
      for (const line of linesOf(state.draft as string).slice(
        place.draft.start,
        endOf(place.draft),
      ))
        this.owed.delete(line)
    this.asked += 1
    this.follow(chooseSide(state, place.id, side))
  }

  reopen(): void {
    const stored = storedDraft(this.state)
    this.todo = []
    this.replies = []
    if (stored === null) {
      this.state = openedFile({ content: this.disk, version: versionOf(this.disk) }, true)
      this.view = this.disk
      for (const line of linesOf(this.disk)) this.seen.add(line)
      return
    }
    const step = reopened(structuredClone(stored), true)
    if (step === null) throw new Error('what was stored is not read')
    this.view = shownContent(step.state) as string
    this.follow(step)
  }

  /** The source takes no save under the name it came with. */
  private rename(at: number): void {
    const [sent] = this.wire.splice(at % Math.max(1, this.wire.length), 1)
    if (sent === undefined) return
    const { id, expected } = sent.request
    const press = `${pressOf(id)}'`
    if (this.turnedAway.get(pressOf(id)) === expected) this.turnedAway.set(press, expected)
    this.replies.push({ id, answer: { kind: 'renamed', press } })
  }

  serve(at: number, raced: boolean): void {
    const [sent] = this.wire.splice(at % Math.max(1, this.wire.length), 1)
    if (sent === undefined) return
    const { id, content, expected } = sent.request
    if (this.refused.has(id)) throw new Error('a save came after it was given up')
    const put = content as string
    const isOver = this.rules.isConditional && versionOf(this.disk) !== expected
    if (isOver) {
      this.turnedAway.set(pressOf(id), expected)
      return this.reply(id, { kind: 'conflict', version: versionOf(this.disk) })
    }
    let aside: SetAside | undefined
    // What was set aside comes back as the person's draft, and another may have written there meanwhile.
    if (raced && !this.rules.isApart) {
      this.write(id.length, 1, 1)
      aside = { id: `aside-${id}` }
      this.aside.set(aside.id, this.disk)
    }
    const kept = new Set(linesOf(put))
    for (const line of linesOf(this.disk))
      if (!kept.has(line) && !this.seen.has(line))
        this.unseen.push({ line, aside: aside?.id ?? null })
    this.disk = put
    for (const line of kept) this.owed.delete(line)
    this.reply(id, {
      kind: 'saved',
      version: versionOf(put),
      ...(aside !== undefined && { aside }),
    })
  }

  private reply(id: string, answer: SettledSave): void {
    this.outcomes.set(id, answer)
    this.replies.push({ id, answer })
  }

  hear(at: number): void {
    const [reply] = this.replies.splice(at % Math.max(1, this.replies.length), 1)
    if (reply !== undefined) this.step({ kind: 'answered', ...reply })
  }

  silence(isLost: boolean): void {
    const { state } = this
    if (state.kind !== 'saving' || state.step.kind !== 'sending') return
    const { id } = state.step
    if (isLost) this.wire = this.wire.filter(({ request }) => request.id !== id)
    this.step({ kind: 'answered', id, answer: { kind: 'unknown' } })
  }

  private outcomeOf(id: string, memory: SourceMemory): SaveOutcome {
    const known = this.outcomes.get(id)
    if (memory === 'all') return known ?? { kind: 'never-arrived' }
    // Nothing at all tells of what was put aside once its record is missing: that is not asked of the draft here.
    return known?.kind === 'saved' && (memory === 'record' || known.aside !== undefined)
      ? known
      : { kind: 'forgotten' }
  }

  private sent(request: SaveRequest): void {
    if (this.state.isComposing) throw new Error('a save took a character that is being composed')
    if (this.turnedAway.get(pressOf(request.id)) === request.expected)
      throw new Error('a save is made again from the version it was turned away with')
    this.wire.push({ request })
  }

  /** Without all its memory the source has not caught up with the file either. Never both of one save: only the content
   * tells then what came of it. */
  async work(at: number, memory: SourceMemory): Promise<void> {
    const [todo] = this.todo.splice(at % Math.max(1, this.todo.length), 1)
    switch (todo?.kind) {
      case undefined:
        return
      case 'look':
        return this.step({
          kind: 'looked',
          ticket: todo.ticket,
          answer: {
            kind: 'found',
            now:
              memory !== 'all' && this.state.kind !== 'unsure'
                ? this.state.read
                : { content: this.disk, version: versionOf(this.disk) },
          },
        })
      case 'read-aside':
        return this.step({
          kind: 'aside-read',
          ticket: todo.ticket,
          content: this.aside.get(todo.aside.id) ?? null,
        })
      case 'merge':
        return this.step({
          kind: 'merged',
          ticket: todo.ticket,
          answer: await this.rules.merge(todo.request),
        })
      case 'ask': {
        const { id } = todo
        const isOnItsWay = this.wire.some(({ request }) => request.id === id)
        this.wire = this.wire.filter(({ request }) => request.id !== id)
        if (isOnItsWay) this.refused.add(id)
        return this.step({ kind: 'outcome', id, outcome: this.outcomeOf(id, memory) })
      }
    }
  }

  private follow({ state, todo }: DraftStep): void {
    this.state = state
    for (const each of todo)
      if (each.kind === 'show') {
        if (each.from !== this.view) throw new Error('the view shows something else')
        this.view = applied(this.view, textEdits(each.from, each.to as string))
      } else if (each.kind === 'save') this.sent(each.request)
      else if (each.kind !== 'point-to') this.todo.push(each)
    const { said } = state.notes
    if (said?.kind === 'set-aside') this.told.add(said.aside.id)
    for (const line of linesOf(shownContent(state) as string)) this.seen.add(line)
  }

  async settled(): Promise<readonly string[]> {
    if (this.state.isComposing) this.step({ kind: 'composing', isComposing: false })
    this.step({ kind: 'heard' })
    for (let round = 0; round < 200; round += 1) {
      const found = this.broken()
      if (found.length > 0) return found
      if (this.todo.length > 0) await this.work(0, 'all')
      else if (this.wire.length > 0) this.serve(0, false)
      else if (this.replies.length > 0) this.hear(0)
      else if (this.state.kind === 'overlapping' && this.state.catching === null)
        this.choose(0, 'draft')
      else if (this.state.kind === 'drafted') this.press(3)
      else break
    }
    const { state } = this
    const said: string[] = []
    if (state.kind !== 'clean') said.push(`never comes to rest: ${JSON.stringify(state)}`)
    if (this.view !== this.disk) said.push(`shows ${this.view} for ${this.disk}`)
    if (this.owed.size > 0) said.push(`not saved: ${[...this.owed].join()}`)
    return said
  }

  broken(): readonly string[] {
    const { state } = this
    const shown = shownContent(state) as string
    const drawn = new Set(linesOf(shown))
    const said: string[] = []
    if (this.view !== shown) said.push(`the view shows ${this.view}, the draft is ${shown}`)
    for (const line of this.owed) if (!drawn.has(line)) said.push(`lost what was typed: ${line}`)
    for (const { line, aside } of this.unseen)
      if (!this.seen.has(line) && !isAccounted(state, aside, this.told))
        said.push(`a save took away what nobody saw: ${line}`)
    const isWaiting = state.kind === 'saving' || state.kind === 'unsure'
    if (this.wire.length > (isWaiting ? 1 : 0)) said.push('a save is on its way behind the back')
    if (this.rules.isApart && state.kind === 'overlapping') said.push('asked, and both kept apart')
    if (state.read.version !== versionOf(state.read.content as string))
      said.push('the version is of another content')
    if (state.kind === 'overlapping' && state.overlaps.kind === 'lines')
      for (const { was, draft, now } of state.overlaps.places) {
        const mine = linesOf(shown).slice(draft.start, endOf(draft)).join('')
        const theirs = linesOf(state.read.content as string)
          .slice(now.start, endOf(now))
          .join('')
        if (theirs === was || theirs === mine)
          said.push(`asked where only one side changed: ${was}`)
      }
    return said
  }
}

function isAccounted(state: FileDraft, aside: string | null, told: ReadonlySet<string>): boolean {
  if (aside === null) return false
  if (told.has(aside) || state.kind === 'unsure') return true
  if (state.kind !== 'saving') return false
  const { step } = state
  return (
    step.kind === 'sending' ||
    step.kind === 'reading-aside' ||
    (step.kind !== 'looking' && step.kind !== 'composing' && step.incoming.kind === 'aside')
  )
}

export function applied(text: string, edits: readonly TextEdit[]): string {
  const lines = linesOf(text)
  const offset = ({ line, column }: TextEdit['from']) =>
    lines.slice(0, line).join('').length + column
  return edits.toReversed().reduce((now, { from, to, insert }) => {
    return now.slice(0, offset(from)) + insert + now.slice(offset(to))
  }, text)
}
