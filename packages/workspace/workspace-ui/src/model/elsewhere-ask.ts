import type { ElsewhereAnswer, FileContent, FileSource } from '@omne-harness/file-view-contract'
import type { FileAt } from './file-reads.ts'
import type { FileWrites } from './file-writes.ts'
import type { WatchedInstance } from './file-watch.ts'
import { Listeners } from './listeners.ts'
import { NO_WRITING } from './words.ts'
import type { WriteFate } from './write-ends.ts'

/** An instance a file can be put in, as a person knows it. */
export type PlaceChoice = Readonly<{ at: WatchedInstance; label: string }>

export type AskedPlace = Readonly<{
  /** Where the person can put it: the instance the file is in comes first. */
  choices: readonly PlaceChoice[]
  at: WatchedInstance
  path: string
  isSaving: boolean
  said: string | null
}>

export type ElsewhereGiven = Readonly<{
  writes: Pick<FileWrites, 'names' | 'put' | 'fate'>
  choices: () => Promise<readonly PlaceChoice[]>
  /** The source of what was just put there. */
  opened: (choice: PlaceChoice, path: string) => Promise<FileSource | string>
}>

type Asking = Readonly<{ content: FileContent; answer: (answer: ElsewhereAnswer) => void }>

const directoryOf = (path: string): string => path.split('/').slice(0, -1).join('/')

/** A path as a person writes it; null when it names no place in the instance. */
export function writtenPath(text: string): string | null {
  const parts = text
    .trim()
    .split('/')
    .filter(part => part !== '' && part !== '.')
  return parts.length === 0 || parts.includes('..') ? null : parts.join('/')
}

function wordsOf(path: string, end: Exclude<WriteFate, { kind: 'written' }>): string {
  switch (end.kind) {
    case 'conflict':
      return `${path} 已经有了，换个名字`
    case 'absent':
      return `没有 ${directoryOf(path) || '这个'} 这个目录`
    case 'denied':
      return `没有存上：${NO_WRITING}`
    case 'refused':
    case 'unavailable':
      return `没有存上：${end.reason}`
    case 'never-seen':
      return '没有存上：服务没有收到，再存一次'
    case 'forgotten':
    case 'no-word':
    case 'unknown':
      return `不知道存上没有，先看一眼 ${path} 在不在`
  }
}

/** Asks the person where else to put what they typed. It stays asked until it is put somewhere or given up. */
export class ElsewhereAsk {
  readonly told = new Listeners()
  readonly #given: ElsewhereGiven
  #place: AskedPlace | null = null
  #asking: Asking | null = null

  constructor(given: ElsewhereGiven) {
    this.#given = given
  }

  readonly read = (): AskedPlace | null => this.#place

  ask({ at, path }: FileAt, label: string, content: FileContent): Promise<ElsewhereAnswer> {
    this.cancel()
    const own = { at, label }
    this.#set({ choices: [own], at, path, isSaving: false, said: null })
    void this.#given.choices().then(
      all => {
        const others = all.filter(each => each.at.instance !== at.instance)
        if (this.#place !== null) this.#set({ ...this.#place, choices: [own, ...others] })
      },
      () => undefined,
    )
    return new Promise(answer => {
      this.#asking = { content, answer }
    })
  }

  readonly change = (to: Partial<Pick<AskedPlace, 'at' | 'path'>>): void => {
    if (this.#place !== null && !this.#place.isSaving)
      this.#set({ ...this.#place, ...to, said: null })
  }

  readonly cancel = (): void => {
    if (this.#place?.isSaving !== true) this.#answer({ kind: 'cancelled' })
  }

  readonly put = async (): Promise<void> => {
    const [asked, asking] = [this.#place, this.#asking]
    const choice = asked?.choices.find(({ at }) => at.instance === asked.at.instance)
    if (asked === null || asking === null || choice === undefined || asked.isSaving) return
    const path = writtenPath(asked.path)
    if (path === null) return this.#set({ ...asked, said: '写一个这个工作区里的路径' })
    this.#set({ ...asked, isSaving: true, said: null })
    const { opened } = this.#given
    const end = await this.#putAt({ at: choice.at, path }, asking.content)
    if (end.kind !== 'written')
      return this.#set({ ...asked, isSaving: false, said: wordsOf(path, end) })
    const source = await opened(choice, path)
    this.#answer(
      typeof source === 'string'
        ? { kind: 'not-saved', reason: `存在了 ${path}，可是打不开它：${source}` }
        : { kind: 'saved', source, version: end.version },
    )
  }

  async #putAt(file: FileAt, content: FileContent): Promise<WriteFate> {
    const { names, put, fate } = this.#given.writes
    const id = names.next()
    const end = await put(file, id, content, null)
    if (end.kind === 'name-refused') return this.#putAt(file, content)
    return end.kind === 'unknown' ? fate(file.at, id) : end
  }

  #answer(answer: ElsewhereAnswer): void {
    const asking = this.#asking
    this.#asking = null
    if (this.#place !== null) this.#set(null)
    asking?.answer(answer)
  }

  #set(place: AskedPlace | null): void {
    this.#place = place
    this.told.tell()
  }
}
