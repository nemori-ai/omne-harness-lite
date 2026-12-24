import {
  bytesOf,
  contentOf,
  type FileContent,
  type FileSource,
  type SaveAnswer,
  type SaveOutcome,
  type SaveRequest,
  type SourceAccess,
  type SourceFacts,
  type SourceNews,
} from '@omne-harness/file-view-contract'
import { mergeByLines } from '@omne-harness/file-view-contract/testing'

export async function digestOf(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  return `sha256:${[...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')}`
}

const SHUT = { kind: 'read-only', reason: '没有写这个工作区的权限' } as const

/** A file of a workspace that is not there yet: it is written by others too, and what is asked of it can come late,
 * be lost, or meet a file that changed at that moment. */
export class LivingFile {
  readonly identity: string
  readonly saves: SaveRequest[] = []
  readonly asked: string[] = []
  merges = 0
  /** Answers wait here instead of coming at once. */
  held: (() => void)[] | null = null
  /** What becomes of the next save that comes. */
  next: 'answered' | 'lost' | 'lost-on-the-way' | 'raced' | 'refused' = 'answered'
  isForgetful = false
  isSilent = false
  elsewhere: FileSource['saveElsewhere']
  readonly #listeners = new Set<(news: SourceNews) => void>()
  readonly #outcomes = new Map<string, SaveAnswer>()
  readonly #given = new Set<string>()
  #content: FileContent
  #facts: SourceFacts
  /** What stands there, whether the facts have caught up with it or not. */
  #stands: Pick<SourceFacts, 'bytes' | 'version'>
  #aside: FileContent = ''
  #isGone = false
  #late: { text: string; by: string } | null = null

  private constructor(content: FileContent, facts: SourceFacts) {
    this.#content = content
    this.#facts = facts
    this.#stands = facts
    this.identity = JSON.stringify(['living', facts.origin])
  }

  static async of(
    origin: string,
    content: FileContent,
    given: Partial<SourceFacts> = {},
  ): Promise<LivingFile> {
    const bytes = bytesOf(content)
    const file = new LivingFile(content, {
      name: origin.split('/').at(-1) ?? origin,
      origin,
      mediaType: 'text/plain',
      bytes: bytes.byteLength,
      version: await digestOf(bytes),
      scriptsOpen: 'reading',
      access: SHUT,
      ...given,
    })
    if (given.access === undefined) file.#facts = { ...file.#facts, access: file.#open() }
    return file
  }

  get disk(): FileContent {
    return this.#content
  }

  readonly source = (): FileSource => ({
    identity: this.identity,
    facts: () => this.#facts,
    read: async () => {
      await this.#turn()
      if (this.#isGone) return { kind: 'gone' }
      return this.#facts.version === this.#stands.version
        ? { kind: 'read', bytes: bytesOf(this.#content) }
        : { kind: 'changed' }
    },
    watch: listener => {
      this.#listeners.add(listener)
      return () => this.#listeners.delete(listener)
    },
    merge: async request => {
      this.merges += 1
      await this.#turn()
      return mergeByLines(request)
    },
    ...(this.elsewhere === undefined ? {} : { saveElsewhere: this.elsewhere }),
  })

  async write(content: FileContent, by?: string): Promise<void> {
    await this.#put(content)
    this.tell(by)
  }

  /** Someone else writes the file, and nobody is told: the next save finds out. */
  readonly writeUnheard = (content: FileContent): Promise<void> => this.#put(content)

  /** Someone else writes the file, and the source itself has not noticed yet. */
  readonly writeUnnoticed = (content: FileContent): Promise<void> => this.#place(content)

  /** The source has noticed what stands there, and tells. */
  notice(by?: string): void {
    this.#facts = { ...this.#facts, ...this.#stands }
    this.tell(by)
  }

  tell(by?: string): void {
    this.#say({ kind: 'changed', ...(by !== undefined && { by }) })
  }

  become(facts: Partial<SourceFacts>): void {
    this.#facts = { ...this.#facts, ...facts }
    this.tell()
  }

  shut = (): void => this.become({ access: SHUT })
  reopen = (): void => this.become({ access: this.#open() })

  vanish(): void {
    this.#isGone = true
    this.become({ doubt: '这个文件不在了' })
  }

  move(to: LivingFile): void {
    this.#say({ kind: 'moved', to: to.source() })
  }

  /** Another writes this at the very moment of the next save. */
  race(text: string, by: string): void {
    this.next = 'raced'
    this.#late = { text, by }
  }

  release(): void {
    const { held } = this
    this.held = null
    for (const go of held ?? []) go()
  }

  #say(news: SourceNews): void {
    for (const listener of this.#listeners) listener(news)
  }

  async #place(content: FileContent): Promise<void> {
    const bytes = bytesOf(content)
    const version = await digestOf(bytes)
    this.#content = content
    this.#isGone = false
    this.#stands = { bytes: bytes.byteLength, version }
  }

  async #put(content: FileContent): Promise<void> {
    await this.#place(content)
    this.#facts = { ...this.#facts, ...this.#stands }
  }

  async #turn(): Promise<void> {
    const { held } = this
    if (held !== null) await new Promise<void>(resolve => held.push(resolve))
  }

  #open(): SourceAccess {
    return {
      kind: 'writable',
      save: async request => {
        await this.#turn()
        const how = this.next
        this.next = 'answered'
        if (how === 'lost-on-the-way') return { kind: 'unknown' }
        const answer = await this.#take(request, how)
        this.#outcomes.set(request.id, answer)
        return how === 'lost' ? { kind: 'unknown' } : answer
      },
      outcomeOf: async (id): Promise<SaveOutcome> => {
        this.asked.push(id)
        await this.#turn()
        if (this.isSilent) return { kind: 'no-word' }
        this.#given.add(id)
        if (this.isForgetful) return { kind: 'forgotten' }
        const known = this.#outcomes.get(id)
        return known === undefined || known.kind === 'unknown' ? { kind: 'never-arrived' } : known
      },
      readAside: async () => ({ kind: 'read', bytes: bytesOf(this.#aside) }),
    }
  }

  async #take(request: SaveRequest, how: LivingFile['next']): Promise<SaveAnswer> {
    if (this.#given.has(request.id)) throw new Error('a save came after it was given up')
    this.saves.push(request)
    if (how === 'refused') return { kind: 'refused', reason: '磁盘满了' }
    const { version: standing } = this.#stands
    if (standing !== request.expected) return { kind: 'conflict', version: standing }
    if (how === 'raced') this.#aside = this.#late?.text ?? ''
    await this.#put(request.content)
    const { version } = this.#facts
    this.tell('你')
    return how === 'raced'
      ? { kind: 'saved', version, aside: { id: request.id, where: '「可能盖掉的」里' } }
      : { kind: 'saved', version }
  }
}

export const textOf = (content: FileContent): string =>
  typeof content === 'string' ? content : String(contentOf(content))
