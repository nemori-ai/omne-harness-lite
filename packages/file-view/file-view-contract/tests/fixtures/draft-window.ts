import {
  chooseSide,
  openedFile,
  shownContent,
  stepDraft,
  textEdits,
  type DraftEvent,
  type DraftStep,
  type DraftTodo,
  type FileContent,
  type FileDraft,
  type FileVersion,
  type LineOverlap,
  type MergeAnswer,
  type MergeRequest,
  type SaveAnswer,
  type SaveOutcome,
  type TextEdit,
} from '../../src/index.ts'
import { mergeByLines } from '../../src/testing/index.ts'

export const version = (content: FileContent, name = `v:${String(content)}`): FileVersion => ({
  content,
  version: name,
})

type Waits = Exclude<DraftTodo, { kind: 'show' }>

/** One file in a window. Reading and merging answer at once unless `isSlow`; a save waits for the case to answer it. */
export class DraftWindow {
  state: FileDraft
  file: FileContent
  isSlow = false
  /** The source has not caught up with the file: it still has the version that was read. */
  isLate = false
  /** What the view was given to draw. */
  edits: TextEdit[] = []
  waits: Waits[] = []
  merge: (request: MergeRequest) => MergeAnswer = mergeByLines

  constructor(text: FileContent, mergesByLines = true) {
    this.file = text
    this.state = openedFile(version(text), mergesByLines)
  }

  get shown(): FileContent {
    return shownContent(this.state)
  }

  get said() {
    return this.state.notes.said
  }

  follow({ state, todo }: DraftStep): this {
    this.state = state
    for (const each of todo)
      if (each.kind === 'show') this.edits.push(...textEdits(String(each.from), String(each.to)))
      else this.waits.push(each)
    if (!this.isSlow) this.goOn()
    return this
  }

  do(event: DraftEvent): this {
    return this.follow(stepDraft(this.state, event))
  }

  /** Answers one after another what the window reads and merges. */
  goOn(): this {
    const at = this.waits.findIndex(({ kind }) => kind === 'look' || kind === 'merge')
    const [each] = at === -1 ? [] : this.waits.splice(at, 1)
    if (each?.kind === 'look')
      this.do({
        kind: 'looked',
        ticket: each.ticket,
        answer: { kind: 'found', now: this.isLate ? this.state.read : version(this.file) },
      })
    if (each?.kind === 'merge')
      this.do({ kind: 'merged', ticket: each.ticket, answer: this.merge(each.request) })
    return this
  }

  type(draft: FileContent): this {
    return this.do({ kind: 'typed', draft })
  }

  press(mostWrites = 3): this {
    return this.do({ kind: 'press', press: 'p', mostWrites })
  }

  becomes(file: FileContent, by?: string): this {
    this.file = file
    return this.do({ kind: 'heard', ...(by !== undefined && { by }) })
  }

  private take<K extends Waits['kind']>(kind: K): Extract<Waits, { kind: K }> {
    const found = this.waits.find((each): each is Extract<Waits, { kind: K }> => each.kind === kind)
    if (found === undefined) throw new Error(`nothing waits for ${kind}`)
    this.waits = this.waits.filter(each => each !== found)
    return found
  }

  /** What was sent to be saved. */
  get sent() {
    return this.waits.flatMap(each => (each.kind === 'save' ? [each.request] : []))
  }

  answer(answer: SaveAnswer): this {
    const { request } = this.take('save')
    if (answer.kind === 'saved') this.file = request.content
    return this.do({ kind: 'answered', id: request.id, answer })
  }

  /** Another version stands there; a file nobody changed for the case is said to be some other one. */
  conflicts(): this {
    const { version: now } = version(this.file)
    return this.answer({
      kind: 'conflict',
      version: now === this.state.read.version ? 'v:new' : now,
    })
  }

  saves(): this {
    const [request] = this.sent
    return this.answer({ kind: 'saved', version: version(request?.content ?? '').version })
  }

  outcome(outcome: SaveOutcome): this {
    return this.do({ kind: 'outcome', id: this.take('ask').id, outcome })
  }

  readAside(content: FileContent | null): this {
    return this.do({ kind: 'aside-read', ticket: this.take('read-aside').ticket, content })
  }

  get overlaps(): readonly LineOverlap[] {
    const { state } = this
    return state.kind === 'overlapping' && state.overlaps.kind === 'lines'
      ? state.overlaps.places
      : []
  }

  choose(side: 'draft' | 'now', at = 0): this {
    const { state } = this
    if (state.kind !== 'overlapping') throw new Error('there is nothing to choose')
    const { overlaps } = state
    const id = overlaps.kind === 'whole' ? overlaps.id : overlaps.places[at]?.id
    if (id === undefined) throw new Error('there is no such overlap')
    return this.follow(chooseSide(state, id, side))
  }
}
