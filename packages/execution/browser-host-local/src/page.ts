import {
  Stopped,
  type DocumentId,
  type DriverAction,
  type DriverOutcome,
  type DriverPage,
  type FilePart,
  type FileTaken,
  type NodeId,
  type PageNews,
  type PageSize,
  type PersonInput,
  type Picture,
  type Point,
  type QuestionAnswer,
  type TreeNode,
} from '@omne-harness/browser'
import type { PageChallenge, PageEvent } from '@omne-harness/browser-contract'
import type { HostAsk } from './driver.ts'
import type {
  HostDestination,
  HostInput,
  HostSaid,
  PageProbe,
  PageScript,
} from './host-protocol.ts'
import type { FileRoom } from './file-room.ts'
import { FrameBook, type InFrame } from './frame-book.ts'

const APPEARS_POLL_MS = 100
const LOOK_MS = 20
const MOVING_MS = 1_500
const BLANK_MS = 10_000
const REACH_TRIES = 3
const REACH_GAP_MS = 50
const HOVER_MS = 60
const LIST_OPENS_MS = 120
const FRAME_DEPTH = 3
const MAX_FRAMES = 12
const DONE: DriverOutcome = { kind: 'done' }

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

type OnNode = Extract<DriverAction, { do: 'click' | 'hover' | 'fill' | 'select' }>

const SUITS: Readonly<Record<OnNode['do'], (kind: PageProbe['kind']) => boolean>> = {
  click: () => true,
  hover: () => true,
  fill: kind => kind === 'editable',
  select: kind => kind === 'select' || kind === 'combobox',
}

/** One page of a host, driven through the script beside it and the input the host gives its view. */
export class HostPage implements DriverPage {
  readonly #target: string
  readonly #host: HostAsk
  readonly #gone: () => void
  readonly #files: FileRoom
  /** What the names of the files asked for are, by question. */
  readonly #offered = new Map<number, string>()
  readonly #gate: () => boolean
  readonly #sent = new Set<Promise<unknown>>()
  /** Whether an input of the action at work was sent. */
  #began = false
  readonly #frames = new FrameBook()
  #events: PageEvent[] = []
  #news: ((news: PageNews) => void) | undefined
  #size: PageSize | undefined

  constructor(
    target: string,
    ask: HostAsk,
    files: FileRoom,
    gate: () => boolean,
    gone: () => void,
  ) {
    this.#files = files
    this.#target = target
    this.#host = ask
    this.#gate = gate
    this.#gone = gone
  }

  heard(happened: PageEvent): void {
    this.#events.push(happened)
  }

  told(news: PageNews): void {
    if (news.kind === 'face') this.#size = news.face
    if (news.kind === 'asked' && news.question.kind === 'download')
      this.#offered.set(news.ask, news.question.name)
    if (news.kind === 'settled') this.#offered.delete(news.ask)
    this.#news?.(news)
  }

  onNews(listener: (news: PageNews) => void): void {
    this.#news = listener
  }

  async watch(width: number): Promise<void> {
    await this.#host({ do: 'watch', target: this.#target, width })
  }

  async unwatch(): Promise<void> {
    await this.#host({ do: 'watch', target: this.#target, width: null })
  }

  seen(number: number): void {
    void this.#host({ do: 'seen', target: this.#target, number }).catch(() => undefined)
  }

  async attend(attended: boolean): Promise<void> {
    await this.#host({ do: 'attend', target: this.#target, attended })
  }

  async use(inputs: readonly PersonInput[]): Promise<void> {
    await this.#host({ do: 'use', target: this.#target, inputs })
  }

  async resize(size: PageSize): Promise<void> {
    await this.#host({ do: 'resize', target: this.#target, ...size })
  }

  handFile(part: FilePart): Promise<FileTaken> {
    return this.#files.take(this.#target, part)
  }

  async answer(to: number, answer: QuestionAnswer | null): Promise<void> {
    const said = answer === null ? null : await this.#said(to, answer)
    await this.#host({ do: 'answer', target: this.#target, to, answer: said })
  }

  async #said(to: number, { files, save, ...plain }: QuestionAnswer): Promise<HostSaid | null> {
    if (files !== undefined) return { ...plain, paths: this.#files.picked(this.#target, to, files) }
    const name = this.#offered.get(to)
    if (name === undefined) return plain
    const path = save === true ? await this.#files.placeFor(name) : undefined
    return path === undefined ? null : { ...plain, path }
  }

  /** The one place a command of the agent leaves: the gate is asked in the same turn it is written. */
  #ask: HostAsk = command => {
    if (!this.#gate()) return Promise.reject(new Stopped('the gate is shut'))
    return this.#send(command)
  }

  #send: HostAsk = command => {
    const answer = this.#host(command)
    if (command.do !== 'load') {
      const sent: Promise<unknown> = answer
        .catch(() => undefined)
        .then(() => void this.#sent.delete(sent))
      this.#sent.add(sent)
    }
    return answer
  }

  async still(): Promise<void> {
    while (this.#sent.size > 0) await Promise.all(this.#sent)
  }

  async halt(): Promise<void> {
    await this.#send({ do: 'halt', target: this.#target })
  }

  async #in<M extends keyof PageScript>(
    frame: string | null,
    method: M,
    ...args: Parameters<PageScript[M]>
  ): Promise<Awaited<ReturnType<PageScript[M]>>> {
    const { value } = await this.#ask({ do: 'ask', target: this.#target, frame, method, args })
    return value as Awaited<ReturnType<PageScript[M]>>
  }

  #page<M extends keyof PageScript>(method: M, ...args: Parameters<PageScript[M]>) {
    return this.#in(null, method, ...args)
  }

  async #input(input: HostInput): Promise<boolean> {
    const known = this.#ask({ do: 'input', target: this.#target, ...input })
    if (this.#gate()) {
      this.#began = true
      if ('x' in input && this.#size !== undefined) {
        const { width, height } = this.#size
        const pressed = input.act === 'click'
        this.told({ kind: 'agent', pressed, fx: input.x / width, fy: input.y / height })
      }
    }
    return (await known).known
  }

  /** Waits until a document has been quiet for a while from now on, at most so long. A page on its way to another, or
   * still read in, is given a little more, and one with nothing drawn yet the most. No question is left open in a page meanwhile: one that leaves answers none. */
  async #settle(frame: string | null, capMs: number, quietMs: number): Promise<void> {
    const now = () =>
      /* wall-clock: operation-timing -- How long to wait for a page to be quiet. */ performance.now()
    const began = now()
    while (this.#gate()) {
      const [calm, { leaving }] = await Promise.all([
        this.#in(frame, 'calm').catch(() => undefined),
        this.#ask({ do: 'leaving', target: this.#target }),
      ])
      if (calm === undefined && frame !== null) return
      const blank = calm?.blank === true
      const moving = leaving || calm === undefined || calm.loading || blank
      const spent = now() - began
      if (spent >= (blank ? BLANK_MS : moving ? Math.max(capMs, MOVING_MS) : capMs)) return
      if (!moving && !calm.busy && Math.min(calm.quietMs, spent) >= quietMs) return
      await pause(LOOK_MS)
    }
  }

  document(): Promise<DocumentId> {
    return this.#page('document')
  }

  async go(destination: HostDestination): Promise<'arrived' | 'failed' | 'unknown'> {
    const { outcome } = await this.#ask({ do: 'load', target: this.#target, ...destination })
    if (outcome === 'arrived') await this.#settle(null, 650, 70)
    return outcome
  }

  async facts() {
    const { url, title } = await this.#send({ do: 'facts', target: this.#target })
    return { url, title }
  }

  async #documents<T>(
    read: (frame: string | null) => Promise<T>,
    inside: (found: T, frame: string | null) => readonly string[],
  ): Promise<T[]> {
    const found = [await read(null)]
    let level = inside(found[0] as T, null)
    for (let depth = 0; depth < FRAME_DEPTH && level.length > 0; depth += 1) {
      const names = level.slice(0, MAX_FRAMES - found.length + 1)
      const parts = await Promise.all(names.map(name => read(name).catch(() => undefined)))
      level = parts.flatMap((part, at) => {
        if (part === undefined) return []
        found.push(part)
        return inside(part, names[at] as string)
      })
    }
    return found
  }

  async tree(): Promise<readonly TreeNode[]> {
    const shown = new Map<string, NodeId>()
    const trees = await this.#documents(
      async frame => {
        const nodes = await this.#in(frame, 'tree')
        const around = frame === null ? null : (shown.get(frame) ?? null)
        return nodes.map(({ frame: inside, ...node }) => {
          const id = this.#frames.idOf(frame, node.node)
          if (inside !== undefined) shown.set(inside, id)
          const parent = node.parent === null ? around : this.#frames.idOf(frame, node.parent)
          return { inside, node: { ...node, node: id, parent } }
        })
      },
      (nodes, frame) =>
        nodes.flatMap(({ inside }) => {
          if (inside === undefined) return []
          this.#frames.put(inside, frame)
          return [inside]
        }),
    )
    return trees.flat().map(({ node }) => node)
  }

  alive(node: NodeId): Promise<boolean> {
    const at = this.#frames.placeOf(node)
    return this.#in(at.frame, 'alive', at.node).catch(() => {
      if (at.frame === null) throw new Error('the page cannot be asked')
      return false
    })
  }

  async frameOriginOf(node: NodeId): Promise<string | undefined> {
    const at = this.#frames.placeOf(node)
    return (await this.#in(at.frame, 'origin', at.node)) ?? undefined
  }

  perform(action: DriverAction): Promise<DriverOutcome> {
    this.#began = false
    return this.#perform(action)
      .then(async outcome => {
        if (outcome.kind === 'done') await this.#settleAfter(action).catch(() => undefined)
        return outcome
      })
      .catch(error =>
        error instanceof Stopped && !this.#began ? { kind: 'stopped' } : { kind: 'unknown' },
      )
  }

  async #perform(action: DriverAction): Promise<DriverOutcome> {
    switch (action.do) {
      case 'press':
        return (await this.#input({ act: 'key', key: action.key })) ? DONE : { kind: 'unsuitable' }
      case 'scroll':
        return this.#scroll(action)
      case 'point':
      case 'hover-point':
        return this.#point(action)
      default:
        return this.#onNode(action)
    }
  }

  async #scroll({ direction, node }: Extract<DriverAction, { do: 'scroll' }>) {
    const at = node === undefined ? undefined : this.#frames.placeOf(node)
    const moved =
      at !== undefined && direction === undefined
        ? await this.#in(at.frame, 'reveal', at.node)
        : await this.#in(at?.frame ?? null, 'scroll', direction ?? 'down', at?.node ?? null)
    await pause(APPEARS_POLL_MS)
    return moved ? DONE : ({ kind: 'unknown' } as const)
  }

  async #point(action: Extract<DriverAction, { do: 'point' | 'hover-point' }>) {
    const { width, clientHeight } = await this.#page('viewport')
    const at = { x: action.fx * width, y: action.fy * clientHeight }
    await this.#input({ act: action.do === 'point' ? 'click' : 'move', ...at })
    if (action.do === 'hover-point') await pause(HOVER_MS)
    return DONE
  }

  /** Where an element can be reached; layout still moving is given a moment before it counts as covered. */
  async #reach(at: InFrame): Promise<PageProbe | null> {
    let found = await this.#probe(at)
    for (let tried = 1; tried < REACH_TRIES && found?.obscuredBy !== undefined; tried += 1) {
      const before = found
      await pause(REACH_GAP_MS)
      found = await this.#probe(at)
      if (found?.x === before.x && found.y === before.y) break
    }
    return found
  }

  /** An element's point as the page sees it: from its own document up through each frame around it. */
  async #probe({ frame, node }: InFrame): Promise<PageProbe | null> {
    const own = await this.#in(frame, 'probe', node)
    if (own === null) return null
    let at = this.#seen(frame, own)
    for (let inside = frame; inside !== null;) {
      const around = this.#frames.around(inside)
      const up = await this.#in(around, 'through', inside, at.x, at.y)
      if (up === null) return null
      at = {
        ...this.#seen(around, up),
        ...(at.obscuredBy === undefined ? {} : at),
        x: up.x,
        y: up.y,
      }
      inside = around
    }
    return { ...at, kind: own.kind }
  }

  #seen(frame: string | null, at: Omit<PageProbe, 'kind'>): Omit<PageProbe, 'kind'> {
    return typeof at.obscuredBy === 'number'
      ? { ...at, obscuredBy: this.#frames.idOf(frame, at.obscuredBy) }
      : at
  }

  async #settleAfter(action: DriverAction): Promise<void> {
    const node = 'node' in action ? action.node : undefined
    const frame = node === undefined ? null : this.#frames.placeOf(node).frame
    await Promise.all([
      this.#settle(null, 260, 45),
      frame === null ? undefined : this.#settle(frame, 260, 45),
    ])
  }

  async #onNode(action: OnNode): Promise<DriverOutcome> {
    const place = this.#frames.placeOf(action.node)
    const at = await this.#reach(place).catch(() => null)
    if (at === null) return { kind: 'obscured', by: null }
    if (at.kind === 'disabled' && action.do !== 'hover') return { kind: 'disabled' }
    if (!SUITS[action.do](at.kind)) return { kind: 'unsuitable' }
    if (at.obscuredBy !== undefined) return this.#obscured(at.obscuredBy)
    switch (action.do) {
      case 'click':
        await this.#input({ act: 'click', x: at.x, y: at.y })
        return DONE
      case 'hover':
        await this.#input({ act: 'move', x: at.x, y: at.y })
        await pause(HOVER_MS)
        return DONE
      case 'fill':
        return this.#fill(place, action)
      case 'select':
        return this.#select(place, action, at)
    }
  }

  async #obscured(by: NodeId | null): Promise<DriverOutcome> {
    if (by === null) return { kind: 'obscured', by }
    const tree = await this.tree().catch(() => [])
    return { kind: 'obscured', by: tree.find(node => node.node === by) ?? null }
  }

  async #fill(
    { frame, node }: InFrame,
    action: Extract<DriverAction, { do: 'fill' }>,
  ): Promise<DriverOutcome> {
    if (!(await this.#in(frame, 'take', node))) return { kind: 'obscured', by: null }
    if (action.text === '') await this.#in(frame, 'empty')
    else await this.#input({ act: 'text', text: action.text })
    await this.#marked(frame, node, action.secret)
    return DONE
  }

  /** What was typed is marked whatever the gate says now, so a secret never shows. */
  async #marked(frame: string | null, node: number, secret: boolean): Promise<void> {
    const args = [node, secret] as const
    await this.#send({ do: 'ask', target: this.#target, frame, method: 'typed', args })
  }

  async #select(
    { frame, node }: InFrame,
    action: Extract<DriverAction, { do: 'select' }>,
    at: PageProbe,
  ): Promise<DriverOutcome> {
    if (at.kind === 'select')
      return (await this.#in(frame, 'choose', node, action.option)) ? DONE : { kind: 'no-option' }
    await this.#input({ act: 'click', x: at.x, y: at.y })
    await pause(LIST_OPENS_MS)
    const choice = await this.#in(frame, 'choiceOf', node, action.option)
    if (choice === null) return { kind: 'no-option' }
    return this.#onNode({ do: 'click', node: this.#frames.idOf(frame, choice) })
  }

  async appears(wanted: string, withinMs: number): Promise<boolean> {
    const now = () =>
      /* wall-clock: operation-timing -- How long to look for a text. */ performance.now()
    const until = now() + withinMs
    for (;;) {
      if (!this.#gate()) throw new Stopped('the gate is shut')
      // A page on its way to another cannot be asked just now; the next look asks the one that came.
      if (await this.#says(wanted).catch(() => false)) return true
      if (now() >= until) return false
      await pause(APPEARS_POLL_MS)
    }
  }

  async #everywhere<T>(ask: (frame: string | null) => Promise<T>): Promise<T[]> {
    const parts = await this.#documents(
      async frame => ({ said: await ask(frame), frames: await this.#in(frame, 'frames') }),
      ({ frames }) => frames,
    )
    return parts.map(({ said }) => said)
  }

  async #says(wanted: string): Promise<boolean> {
    return (await this.#everywhere(frame => this.#in(frame, 'says', wanted))).includes(true)
  }

  async text(scope: NodeId | null): Promise<string> {
    if (scope === null) {
      const parts = await this.#everywhere(frame => this.#in(frame, 'text', null))
      return parts.filter(part => part !== '').join('\n\n')
    }
    const at = this.#frames.placeOf(scope)
    return this.#in(at.frame, 'text', at.node)
  }

  async picture(scope: NodeId | null, longSide: number): Promise<Picture> {
    const box =
      scope === null ? await this.#visible() : await this.#box(this.#frames.placeOf(scope))
    if (box === null) throw new Error('the element has nothing to picture')
    const scale = Math.min(1, longSide / Math.max(box.width, box.height))
    const { png } = await this.#ask({ do: 'picture', target: this.#target, scale, ...box })
    const bytes = new Uint8Array(Buffer.from(png, 'base64'))
    return { ...pngSize(bytes), bytes }
  }

  async #visible() {
    const { width, clientHeight } = await this.#page('viewport')
    return { x: 0, y: 0, width, height: clientHeight }
  }

  async #box({ frame, node }: InFrame) {
    const own = await this.#in(frame, 'box', node)
    if (own === null || frame === null) return own
    let middle = { x: own.x + own.width / 2, y: own.y + own.height / 2 }
    for (let inside: string | null = frame; inside !== null; inside = this.#frames.around(inside)) {
      const around = this.#frames.around(inside)
      const up = await this.#in(around, 'through', inside, middle.x, middle.y)
      if (up === null) return null
      middle = up
    }
    const view = await this.#visible()
    const x = Math.max(0, middle.x - own.width / 2)
    const y = Math.max(0, middle.y - own.height / 2)
    return {
      x,
      y,
      width: Math.max(1, Math.min(own.width, view.width - x)),
      height: Math.max(1, Math.min(own.height, view.height - y)),
    }
  }

  async hit({ fx, fy }: Point): Promise<NodeId | null> {
    const view = await this.#visible()
    let at = { x: fx * view.width, y: fy * view.height }
    let frame: string | null = null
    for (let depth = 0; depth <= FRAME_DEPTH; depth += 1) {
      const found: ReturnType<PageScript['hit']> = await this.#in(frame, 'hit', at.x, at.y)
      if (found === null || typeof found === 'number')
        return found === null ? null : this.#frames.idOf(frame, found)
      this.#frames.put(found.frame, frame)
      at = found
      frame = found.frame
    }
    return null
  }

  canvasShare(): Promise<number> {
    return this.#page('canvasShare')
  }

  challenge(): Promise<PageChallenge | null> {
    return this.#page('challenge')
  }

  async viewport() {
    const { y, height, totalHeight } = await this.#page('viewport')
    return { y, height, totalHeight }
  }

  drain(): readonly PageEvent[] {
    const events = this.#events
    this.#events = []
    return events
  }

  async close(): Promise<void> {
    this.#gone()
    await this.#send({ do: 'close', target: this.#target })
  }
}
