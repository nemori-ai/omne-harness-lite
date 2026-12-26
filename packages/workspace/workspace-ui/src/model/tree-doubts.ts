import type { WatchedInstance } from './file-watch.ts'
import { Listeners } from './listeners.ts'
import { nameOf } from './file-tree.ts'
import { notDoneWords, type ActKind, type Doing } from './tree-acts.ts'
import type { TreeWrites } from './tree-writes.ts'

/** Something done in a tree of which nobody knew what became. `id`: by which it can be asked about; null when all is
 * said of it that can be. */
export type Doubt = Readonly<{
  key: string
  doing: Doing
  text: string
  id: string | null
  isAsking: boolean
}>

const NOT_KNOWN: Readonly<Record<ActKind, string>> = {
  make: '建成没有',
  rename: '改了名没有',
  move: '移动了没有',
  remove: '删掉没有',
}

const NOBODY = '服务也说不出，看一眼现在的样子'

const nameIn = ({ kind, path, to }: Doing): string => `「${nameOf(kind === 'make' ? to : path)}」`
const doubtWords = (doing: Doing, why: string): string =>
  `不知道${nameIn(doing)}${NOT_KNOWN[doing.kind]}：${why}。`

/** What nobody knows the end of stays asked about, whatever else the person does and wherever they go meanwhile. */
export class TreeDoubts {
  readonly told = new Listeners()
  readonly #writes: Pick<TreeWrites, 'outcomeOf'>
  #doubts: readonly Doubt[] = []

  constructor(writes: Pick<TreeWrites, 'outcomeOf'>) {
    this.#writes = writes
  }

  readonly all = (): readonly Doubt[] => this.#doubts

  /** `id` is null when the service will never know either. */
  add(doing: Doing, id: string | null): void {
    const text = doubtWords(doing, id === null ? NOBODY : '没有收到答复')
    this.#become([
      ...this.#doubts,
      { key: id ?? crypto.randomUUID(), doing, text, id, isAsking: false },
    ])
  }

  putAway(key: string): void {
    this.#become(this.#doubts.filter(each => each.key !== key))
  }

  /** Whether it is known to be done now. */
  async askAgain(key: string): Promise<boolean> {
    const doubt = this.#doubts.find(each => each.key === key)
    if (doubt === undefined || doubt.id === null || doubt.isAsking) return false
    const { doing, id } = doubt
    this.#change(key, { isAsking: true })
    const end = await this.#writes.outcomeOf(doing.at, id)
    if (end.kind === 'done') this.putAway(key)
    else if (end.kind !== 'unknown')
      this.#change(key, { id: null, text: `${nameIn(doing)}${notDoneWords(doing, end)}。` })
    else if (end.id !== null) this.#change(key, { isAsking: false })
    else this.#change(key, { id: null, text: doubtWords(doing, NOBODY) })
    return end.kind === 'done'
  }

  #change(key: string, to: Partial<Doubt>): void {
    this.#become(this.#doubts.map(each => (each.key === key ? { ...each, ...to } : each)))
  }

  #become(doubts: readonly Doubt[]): void {
    this.#doubts = doubts
    this.told.tell()
  }
}

export const isSameInstance = (one: WatchedInstance, other: WatchedInstance): boolean =>
  one.workspace === other.workspace &&
  one.instance === other.instance &&
  JSON.stringify(one.tenant) === JSON.stringify(other.tenant)
