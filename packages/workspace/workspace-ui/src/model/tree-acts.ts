import type { WorkspaceFileEntryBody } from '@omne-harness/workspace-protocol'
import { isIn, type Move } from './change-names.ts'
import { writtenPath } from './elsewhere-ask.ts'
import { directoryOf, pathBelow } from './file-identity.ts'
import type { FileReads } from './file-reads.ts'
import { nameOf, type FileRoot } from './file-tree.ts'
import { Listeners } from './listeners.ts'
import type { Seen, TreeEnd, TreeWrite, TreeWrites } from './tree-writes.ts'
import { NO_WRITING, treeRefusal } from './words.ts'

export type ActKind = 'make' | 'rename' | 'move' | 'remove'
export type ActedEntry = Extract<WorkspaceFileEntryBody, { kind: 'file' | 'directory' }>

/** What a person is about to do. `path`: of what it is done to, and for a new directory of the one it goes in. */
export type Asked = Readonly<{
  kind: ActKind
  root: FileRoot
  path: string
  text: string
  isBusy: boolean
}>

/** `again`: nobody knows yet what became of it, and it can be asked. */
export type Said = Readonly<{ text: string; again: boolean }>

/** What is where now: to be shown, and in the case of a move for whatever was there to follow. */
export type Acted = Readonly<{
  kind: ActKind
  root: FileRoot
  path: string
  move: Move | null
}>

type Doing = Readonly<{ kind: ActKind; root: FileRoot; path: string; to: string }>

const NOT_DONE: Readonly<Record<ActKind, string>> = {
  make: '没有建成',
  rename: '没有改名',
  move: '没有移动',
  remove: '没有删除',
}
const NOT_KNOWN: Readonly<Record<ActKind, string>> = {
  make: '不知道建成没有',
  rename: '不知道改了名没有',
  move: '不知道移动了没有',
  remove: '不知道删掉没有',
}

function whyNot({ kind, to }: Doing, end: Exclude<TreeEnd, { kind: 'done' | 'unknown' }>): string {
  switch (end.kind) {
    case 'conflict':
      return `${kind === 'move' ? to : `「${nameOf(to)}」`} 已经有了，换一个`
    case 'absent':
      return kind === 'move' ? `没有 ${directoryOf(to)} 这个目录` : '它所在的目录已经不在了'
    case 'denied':
      return NO_WRITING
    case 'refused':
      return treeRefusal(end.reason)
    case 'unavailable':
      return end.why
    case 'never-seen':
      return '服务没有收到，再试一次'
  }
}

/** Where what a person wrote leads; or why it leads nowhere, in words; null when there is nothing to do. */
function goalOf({ kind, path, text }: Asked): Readonly<{ to: string } | { why: string }> | null {
  if (kind === 'remove') return { to: path }
  if (kind === 'move') {
    const written = writtenPath(text)
    if (written === null) return { why: '写一个这个工作区里的位置' }
    const to = text.trim().endsWith('/') ? pathBelow(written, nameOf(path)) : written
    if (to === path) return null
    return isIn(to, path) ? { why: '不能移进它自己里面' } : { to }
  }
  const name = text.trim()
  const isSame = kind === 'rename' && name === nameOf(path)
  if (name === '' || isSame) return null
  if (name.includes('/')) return { why: '名字里不能有 /' }
  if (name === '.' || name === '..') return { why: '这个名字用不了' }
  return { to: pathBelow(kind === 'make' ? path : directoryOf(path), name) }
}

/** What a person changes in the tree, one thing at a time: asked where it stands, then done over what was seen there. */
export class TreeActs {
  readonly told = new Listeners()
  asked: Asked | null = null
  said: Said | null = null
  readonly #writes: TreeWrites
  readonly #reads: Pick<FileReads, 'read' | 'look'>
  #seen: Promise<Seen | string> = Promise.resolve('')
  #unknown: Readonly<{ doing: Doing; id: string }> | null = null

  constructor(writes: TreeWrites, reads: Pick<FileReads, 'read' | 'look'>) {
    this.#writes = writes
    this.#reads = reads
  }

  isOffered({ writable, shut }: FileRoot): boolean {
    return writable && shut === null && this.#writes.isOffered()
  }

  /** `entry`: how it stands in the tree. What is done is done to that and to nothing that comes in its place. */
  ask(kind: ActKind, root: FileRoot, path: string, entry: ActedEntry | null): void {
    if (this.asked?.isBusy === true) return
    if (entry !== null) this.#seen = this.#seenAs(root, path, entry)
    const text = kind === 'make' ? '' : kind === 'move' ? path : nameOf(path)
    this.#unknown = null
    this.said = null
    this.#set({ kind, root, path, text, isBusy: false })
  }

  readonly type = (text: string): void => {
    if (this.asked === null || this.asked.isBusy) return
    this.said = null
    this.#set({ ...this.asked, text })
  }

  readonly cancel = (): void => {
    if (this.asked === null || this.asked.isBusy) return
    this.said = null
    this.#set(null)
  }

  /** Null when nothing was done, or nobody knows. */
  readonly go = async (): Promise<Acted | null> => {
    const { asked } = this
    if (asked === null || asked.isBusy) return null
    const goal = goalOf(asked)
    if (goal === null) return (this.cancel(), null)
    if ('why' in goal) return (this.#say(goal.why), null)
    this.said = null
    this.#set({ ...asked, isBusy: true })
    const doing: Doing = { kind: asked.kind, root: asked.root, path: asked.path, to: goal.to }
    const write = await this.#writeOf(doing)
    if (typeof write === 'string') {
      this.#set(null)
      return (this.#say(`${NOT_DONE[doing.kind]}：${write}`), null)
    }
    const path = doing.kind === 'make' ? doing.to : doing.path
    return this.#settle(doing, await this.#writes.change({ at: doing.root.at, path }, write))
  }

  readonly askAgain = async (): Promise<Acted | null> => {
    const unknown = this.#unknown
    if (unknown === null) return null
    this.#unknown = null
    const { doing, id } = unknown
    return this.#settle(doing, await this.#writes.outcomeOf(doing.root.at, id))
  }

  async #writeOf({ kind, to }: Doing): Promise<TreeWrite | string> {
    if (kind === 'make') return { kind: 'make-directory' }
    const seen = await this.#seen
    if (typeof seen === 'string') return seen
    return kind === 'remove' ? { kind, seen } : { kind: 'move', to, seen }
  }

  async #settle(doing: Doing, end: TreeEnd): Promise<Acted | null> {
    const { kind, root, path, to } = doing
    if (end.kind === 'done') {
      this.said = null
      this.#set(null)
      const move = kind === 'rename' || kind === 'move' ? { from: path, to } : null
      return { kind, root, path: to, move }
    }
    if (end.kind === 'unknown') {
      this.#unknown = end.id === null ? null : { doing, id: end.id }
      this.#set(null)
      const why = end.id === null ? '服务也说不出，看一眼现在的样子' : '没有收到答复'
      return (this.#say(`${NOT_KNOWN[kind]}：${why}`, end.id !== null), null)
    }
    if (end.kind === 'conflict' && end.path === path && kind !== 'make')
      return (await this.#changedMeanwhile(doing), null)
    const isAskedOn = kind !== 'remove' && this.asked !== null
    this.#set(isAskedOn && this.asked !== null ? { ...this.asked, isBusy: false } : null)
    return (this.#say(`${NOT_DONE[kind]}：${whyNot(doing, end)}`), null)
  }

  async #changedMeanwhile({ kind, root, path }: Doing): Promise<void> {
    const there = await this.#reads.look({ at: root.at, path })
    this.#set(null)
    const name = `「${nameOf(path)}」`
    this.#say(
      there.kind === 'gone'
        ? `${NOT_DONE[kind]}：${name} 已经不在了`
        : `${NOT_DONE[kind]}：${name} 刚被改过。看一眼现在的样子，还要就再来一次`,
    )
  }

  async #seenAs(root: FileRoot, path: string, entry: ActedEntry): Promise<Seen | string> {
    if (entry.kind === 'directory') return { kind: 'directory', modifiedMs: entry.modifiedMs }
    const read = await this.#reads.read({ at: root.at, path }, 0, 1)
    if (read.kind === 'read') return { kind: 'file', version: read.value.version }
    return read.kind === 'gone' ? `「${nameOf(path)}」 已经不在了` : read.reason
  }

  #say(text: string, again = false): void {
    this.said = { text: `${text}。`, again }
    this.told.tell()
  }

  #set(asked: Asked | null): void {
    this.asked = asked
    this.told.tell()
  }
}
