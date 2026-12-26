import type { WorkspaceFileEntryBody } from '@omne-harness/workspace-protocol'
import { isIn, type Move } from './change-names.ts'
import { writtenPath } from './elsewhere-ask.ts'
import { directoryOf, pathBelow } from './file-identity.ts'
import { draftsIn, type DraftMarks } from './file-drafts.ts'
import type { FileReads } from './file-reads.ts'
import type { WatchedInstance } from './file-watch.ts'
import { nameOf, type FileRoot } from './file-tree.ts'
import { Listeners } from './listeners.ts'
import type { TreeDoubts } from './tree-doubts.ts'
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

export type Inside =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'read'; count: number; isMore: boolean; hasGit: boolean }>

/** What is where now: to be shown, and in the case of a move for whatever was there to follow. */
export type Acted = Readonly<{
  kind: ActKind
  root: FileRoot
  path: string
  move: Move | null
}>

export type Doing = Readonly<{ kind: ActKind; at: WatchedInstance; path: string; to: string }>

const NOT_DONE: Readonly<Record<ActKind, string>> = {
  make: '没有建成',
  rename: '没有改名',
  move: '没有移动',
  remove: '没有删除',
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

export const notDoneWords = (doing: Doing, end: Parameters<typeof whyNot>[1]): string =>
  `${NOT_DONE[doing.kind]}：${whyNot(doing, end)}`

/** What goes with a thing when it is removed. `drafts`: of files in it, or of itself. */
export function lossWords(inside: Inside | null, drafts: number): string {
  const lost = '找不回来'
  if (inside === null) return drafts === 0 ? lost : `有草稿没存，${lost}`
  if (inside.kind === 'reading') return '在看里面有什么…'
  const typed = drafts === 0 ? [] : [`${String(drafts)} 份草稿没存`]
  if (inside.kind === 'unread') return ['看不了里面有什么', ...typed, lost].join('，')
  const { count, isMore, hasGit } = inside
  const things = isMore ? `不止 ${String(count)} 样` : `有 ${String(count)} 样`
  if (count > 0) return [`里面${things}${hasGit ? '和版本记录' : ''}`, ...typed, lost].join('，')
  if (hasGit) return ['里面是版本记录', ...typed, lost].join('，')
  return typed.length === 0 ? '里面是空的' : ['里面是空的', ...typed].join('，')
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

export const actedBy = (root: FileRoot, { kind, path, to }: Doing): Acted => ({
  kind,
  root,
  path: to,
  move: kind === 'rename' || kind === 'move' ? { from: path, to } : null,
})

/** What a person changes in the tree, one thing at a time: asked where it stands, then done over what was seen there. */
export class TreeActs {
  readonly told = new Listeners()
  asked: Asked | null = null
  said: string | null = null
  inside: Inside | null = null
  readonly doubts: TreeDoubts
  readonly #writes: TreeWrites
  readonly #reads: FileReads
  readonly #drafts: DraftMarks
  #seen: Promise<Seen | string> = Promise.resolve('')

  constructor({
    changes,
    reads,
    drafts,
    doubts,
  }: Readonly<{
    changes: TreeWrites
    reads: FileReads
    drafts: DraftMarks
    doubts: TreeDoubts
  }>) {
    this.#writes = changes
    this.#reads = reads
    this.#drafts = drafts
    this.doubts = doubts
  }

  get loss(): string {
    if (this.asked === null) return ''
    const { root, path } = this.asked
    const typed = draftsIn(this.#drafts, root.at).filter(
      draft => draft.apart === null && isIn(draft.path, path),
    )
    return lossWords(this.inside, typed.length)
  }

  isOffered({ writable, shut }: FileRoot): boolean {
    return writable && shut === null && this.#writes.isOffered()
  }

  /** `entry`: how it stands in the tree. What is done is done to that and to nothing that comes in its place. */
  ask(kind: ActKind, root: FileRoot, path: string, entry: ActedEntry | null): void {
    if (this.asked?.isBusy === true) return
    if (entry !== null) this.#seen = this.#seenAs(root, path, entry)
    const text = kind === 'make' ? '' : kind === 'move' ? path : nameOf(path)
    this.said = null
    this.inside = null
    this.#set({ kind, root, path, text, isBusy: false })
    if (kind === 'remove' && entry?.kind === 'directory') void this.#lookInside(root, path)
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

  readonly go = async (): Promise<Acted | null> => {
    const { asked } = this
    if (asked === null || asked.isBusy) return null
    const goal = goalOf(asked)
    if (goal === null) return (this.cancel(), null)
    if ('why' in goal) return (this.#say(goal.why), null)
    this.said = null
    this.#set({ ...asked, isBusy: true })
    const { kind, root } = asked
    const doing: Doing = { kind, at: root.at, path: asked.path, to: goal.to }
    const write = await this.#writeOf(doing)
    if (typeof write === 'string') {
      this.#set(null)
      return (this.#say(`${NOT_DONE[doing.kind]}：${write}`), null)
    }
    const path = doing.kind === 'make' ? doing.to : doing.path
    return this.#settle(root, doing, await this.#writes.change({ at: root.at, path }, write))
  }

  async #lookInside(root: FileRoot, path: string): Promise<void> {
    const mine = this.asked
    this.inside = { kind: 'reading' }
    this.told.tell()
    const { at } = root
    const [list, git] = await Promise.all([
      this.#reads.list({ at, path }, null),
      this.#reads.look({ at, path: pathBelow(path, '.git') }),
    ])
    if (this.asked?.path !== mine?.path || this.asked?.kind !== 'remove') return
    this.inside =
      list.kind === 'read'
        ? {
            kind: 'read',
            count: list.value.entries.length,
            isMore: list.value.next !== null,
            hasGit: git.kind === 'read',
          }
        : { kind: 'unread' }
    this.told.tell()
  }

  async #writeOf({ kind, to }: Doing): Promise<TreeWrite | string> {
    if (kind === 'make') return { kind: 'make-directory' }
    const seen = await this.#seen
    if (typeof seen === 'string') return seen
    return kind === 'remove' ? { kind, seen } : { kind: 'move', to, seen }
  }

  async #settle(root: FileRoot, doing: Doing, end: TreeEnd): Promise<Acted | null> {
    const { kind, path } = doing
    if (end.kind === 'done') {
      this.said = null
      this.#set(null)
      return actedBy(root, doing)
    }
    if (end.kind === 'unknown') {
      this.doubts.add(doing, end.id)
      return (this.#set(null), null)
    }
    if (end.kind === 'conflict' && end.path === path && kind !== 'make')
      return (await this.#changedMeanwhile(doing), null)
    const isAskedOn = kind !== 'remove' && this.asked !== null
    this.#set(isAskedOn && this.asked !== null ? { ...this.asked, isBusy: false } : null)
    return (this.#say(notDoneWords(doing, end)), null)
  }

  async #changedMeanwhile({ kind, at, path }: Doing): Promise<void> {
    const there = await this.#reads.look({ at, path })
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

  #say(text: string): void {
    this.said = `${text}。`
    this.told.tell()
  }

  #set(asked: Asked | null): void {
    this.asked = asked
    this.told.tell()
  }
}
