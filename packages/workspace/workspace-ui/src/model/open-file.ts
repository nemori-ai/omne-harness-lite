import type { BesideAnswer, FileSource } from '@omne-harness/file-view-contract'
import type { TenantId } from '@omne-harness/public-contract'
import type { ReactNode } from 'react'
import type { FilePlace } from '../ports.ts'
import type { SaveHearing } from '../told-ports.ts'
import { ElsewhereAsk, type PlaceChoice } from './elsewhere-ask.ts'
import { PART_BYTES } from './file-parts.ts'
import { identityOf } from './file-identity.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import { workspaceFileSource } from './file-source.ts'
import { lookAt, type FirstSeen } from './file-standing.ts'
import { nameOf, type FileRoot } from './file-tree.ts'
import type { WatchedInstance } from './file-watch.ts'
import type { FileWrites } from './file-writes.ts'
import type { WatchInstance } from './shared-watch.ts'

export type OpenedFile =
  | Readonly<{ kind: 'opened' }>
  /** Another was asked for meanwhile, or the session was left. */
  | Readonly<{ kind: 'overtaken' }>
  | Readonly<{ kind: 'not-opened'; reason: string }>

/** Opens a file of a root in the place where files are shown. `several`: the origin names the workspace too. */
export type FileOpener = (
  root: Pick<FileRoot, 'at' | 'name'>,
  path: string,
  several: boolean,
  from: SessionAt,
) => Promise<OpenedFile>
export type SessionAt = Readonly<{ scope: string; session: string }>

const notOpened = (reason: string): OpenedFile => ({ kind: 'not-opened', reason })

/** The path a link of a file leads to, from the root of the instance; null when it leads out of it. */
export function linkedPath(from: string, href: string): string | null {
  let path: string
  try {
    path = decodeURIComponent(href.split(/[?#]/u)[0] ?? '')
  } catch {
    return null
  }
  const parts = path.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.length === 0 ? null : parts.join('/')
}

/** An instance as the files in it are told of. `isNamed`: their origin names its workspace too. */
type Within = Readonly<{
  at: WatchedInstance
  name: string
  isNamed: boolean
  from: SessionAt
}>
export type OpenNow = Readonly<{ within: Within; path: string }>

type FileTab = { readonly ask: ElsewhereAsk; file: FileAt; within: Within }

const originIn = ({ name, isNamed }: Within, path: string): string =>
  isNamed ? `${name} · ${path}` : path

export function createFileOpener(
  given: Readonly<{
    reads: FileReads
    writes: FileWrites
    watch: WatchInstance
    place: () => FilePlace | undefined
    after: (ms: number, run: () => void) => () => void
    choices: (tenant: TenantId) => Promise<readonly PlaceChoice[]>
    /** What stands with the file on show: what is asked about it, and `shown`, to be called when the person sees it. */
    drawBeside: (ask: ElsewhereAsk, shown: () => void, now: () => OpenNow) => ReactNode
    seen: (file: FileAt) => void
    saved: (file: FileAt, version: string) => void
    hearing?: (from: SessionAt, file: FileAt) => ReturnType<SaveHearing['begin']> | undefined
    /** A file that is gone is opened all the same while a draft of it is left. */
    hasDraft: (identity: string) => boolean
  }>,
): FileOpener {
  const { reads, writes, watch, place, after, choices, drawBeside, seen, saved, hasDraft } = given
  let latest = 0

  function sourceOf(within: Within, path: string, first: FirstSeen, tab: FileTab): FileSource {
    const file = { at: within.at, path }
    tab.file = file
    tab.within = within
    const openBeside = async (href: string): Promise<BesideAnswer> => {
      const beside = linkedPath(path, href)
      if (beside === null)
        return { kind: 'missing', reason: '这个链接没有指到这个工作区里的一个文件。' }
      const opened = await show(within, beside)
      return opened.kind === 'not-opened'
        ? { kind: 'missing', reason: `打不开 ${beside}：${opened.reason}。` }
        : { kind: 'opened' }
    }
    return workspaceFileSource({
      reads,
      writes,
      watch,
      after,
      file,
      name: nameOf(path),
      origin: originIn(within, path),
      first,
      openBeside,
      async movedTo(to) {
        const there = await lookAt(reads, { at: within.at, path: to }, PART_BYTES)
        return there.kind === 'read' ? sourceOf(within, to, there.value, tab) : null
      },
      saved: version => saved(file, version),
      hearing: () => given.hearing?.(within.from, file),
      saveElsewhere: content => tab.ask.ask(file, within.name, content),
    })
  }

  function tabFor(within: Within, path: string): FileTab {
    const ask = new ElsewhereAsk({
      writes,
      choices: () => choices(within.at.tenant),
      async opened({ at, label }, path) {
        const there = await lookAt(reads, { at, path }, PART_BYTES)
        if (there.kind !== 'read') return there.kind === 'gone' ? '它又不在了' : there.reason
        const isSame = at.instance === within.at.instance
        const into = isSame ? within : { ...within, at, name: label, isNamed: true }
        return sourceOf(into, path, there.value, tab)
      },
    })
    const tab: FileTab = { ask, file: { at: within.at, path }, within }
    return tab
  }

  async function show(within: Within, path: string): Promise<OpenedFile> {
    latest += 1
    const mine = latest
    const open = place()?.here() ?? null
    if (open === null) return notOpened('现在没有打开的会话')
    const answer = await lookAt(reads, { at: within.at, path }, PART_BYTES)
    if (mine !== latest) return { kind: 'overtaken' }
    const isLeft = answer.kind === 'gone' && hasDraft(identityOf({ at: within.at, path }))
    if (answer.kind !== 'read' && !isLeft)
      return notOpened(answer.kind === 'gone' ? '它已经不在了' : answer.reason)
    const tab = tabFor(within, path)
    const first = answer.kind === 'read' ? answer.value : 'gone'
    const source = sourceOf(within, path, first, tab)
    const ask = drawBeside(
      tab.ask,
      () => seen(tab.file),
      () => ({ within: tab.within, path: tab.file.path }),
    )
    const isShown = open({ source, ask }) === 'opened'
    return { kind: isShown ? 'opened' : 'overtaken' }
  }

  return ({ at, name }, path, several, from) => show({ at, name, isNamed: several, from }, path)
}
