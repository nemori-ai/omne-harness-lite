import type { BesideAnswer, FileSource } from '@omne-harness/file-view-contract'
import type { TenantId } from '@omne-harness/public-contract'
import type { ReactNode } from 'react'
import type { FilePlace } from '../ports.ts'
import type { SaveHearing } from '../told-ports.ts'
import { apartFileSource } from './apart-source.ts'
import type { DraftKeeping } from './draft-keeping.ts'
import { ElsewhereAsk, type PlaceChoice } from './elsewhere-ask.ts'
import { PART_BYTES } from './file-parts.ts'
import { identityOf, mentionedFile } from './file-identity.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import { workspaceFileSource } from './file-source.ts'
import { lookAt, type FirstSeen } from './file-standing.ts'
import type { FileMarks } from './file-marks.ts'
import type { FileSeeking } from './file-seeking.ts'
import type { FileTrails } from './file-trails.ts'
import { nameOf, type FileRoot } from './file-tree.ts'
import type { WatchedInstance } from './file-watch.ts'
import type { FileWrites } from './file-writes.ts'
import { SavedHearing } from './saved-hearing.ts'
import type { WatchInstance } from './shared-watch.ts'

export type OpenedFile =
  | Readonly<{ kind: 'opened' }>
  | Readonly<{ kind: 'overtaken' }>
  | Readonly<{ kind: 'not-opened'; reason: string; isGone?: true }>

/** Opens a file of a root in the place where files are shown. `apart`: what is left of an earlier one there. */
export type FileOpener = (
  root: Pick<FileRoot, 'at' | 'name'>,
  path: string,
  several: boolean,
  from: SessionAt,
  apart?: string | null,
) => Promise<OpenedFile>
export type SessionAt = Readonly<{ scope: string; session: string }>

const NOT_THERE = { kind: 'gone' } as const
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

type FileTab = {
  readonly ask: ElsewhereAsk
  readonly hearing: SavedHearing
  file: FileAt
  within: Within
  apart: string | null
  /** The person put what they typed where this file was. */
  put: { isDone: boolean }
}

const originIn = ({ name, isNamed }: Within, path: string): string =>
  isNamed ? `${name} · ${path}` : path

export function createFileOpener(
  given: Readonly<{
    reads: FileReads
    writes: FileWrites
    watch: WatchInstance
    trails: FileTrails
    marks: FileMarks
    seeking: FileSeeking
    keeping: Pick<DraftKeeping, 'opened' | 'catchUp'>
    place: () => FilePlace | undefined
    after: (ms: number, run: () => void) => () => void
    choices: (tenant: TenantId) => Promise<readonly PlaceChoice[]>
    /** What stands with the file on show: what is asked about it, and `shown`, to be called when the person sees it. */
    drawBeside: (ask: ElsewhereAsk, shown: () => void, now: () => OpenNow) => ReactNode
    seen: (file: FileAt) => void
    saved: (file: FileAt, version: string) => void
    hearing?: (
      from: SessionAt,
      file: FileAt,
      isLate: boolean,
    ) => ReturnType<SaveHearing['begin']> | undefined
    /** A file that is gone is opened all the same while a draft of it is left. */
    hasDraft: (identity: string) => boolean
  }>,
): FileOpener {
  const { reads, writes, watch, trails, marks, seeking, keeping } = given
  const { place, choices, drawBeside, hasDraft } = given
  let latest = 0

  function sourceOf(within: Within, path: string, first: FirstSeen, tab: FileTab): FileSource {
    const file = { at: within.at, path }
    const identity = identityOf(file)
    const put = { isDone: false }
    Object.assign(tab, { file, within, apart: null, put })
    if (first !== 'gone') marks.saw(file, first.mark)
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
      trails,
      after: given.after,
      hearing: tab.hearing,
      isDrafted: () => hasDraft(identity),
      isPutting: () => tab.ask.read() !== null || put.isDone,
      marks,
      seeking,
      looked: () => keeping.opened(identity),
      file,
      name: nameOf(path),
      origin: originIn(within, path),
      first,
      openBeside,
      async movedTo({ path: to, apart }) {
        if (apart !== null) return apartOf(within, to, apart, tab)
        const there = await lookAt(reads, { at: within.at, path: to }, PART_BYTES)
        return there.kind === 'read' ? sourceOf(within, to, there.value, tab) : null
      },
      saved: version => given.saved(file, version),
      saveElsewhere: content => tab.ask.ask(file, within.name, content),
    })
  }

  function apartOf(within: Within, path: string, apart: string, tab: FileTab): FileSource {
    const file = { at: within.at, path }
    tab.hearing.forget()
    Object.assign(tab, { file, within, apart })
    return apartFileSource({
      reads,
      writes,
      file,
      apart,
      name: nameOf(path),
      origin: originIn(within, path),
      openBeside: async () => ({ kind: 'missing', reason: '这个文件不在了，它的链接打不开。' }),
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
        tab.put.isDone = true
        tab.hearing.forget()
        const into = isSame ? within : { ...within, at, name: label, isNamed: true }
        return sourceOf(into, path, there.value, tab)
      },
    })
    const file = { at: within.at, path }
    const hearing = new SavedHearing(isLate => given.hearing?.(tab.within.from, tab.file, isLate))
    const tab: FileTab = { ask, hearing, file, within, apart: null, put: { isDone: false } }
    return tab
  }

  async function show(
    within: Within,
    asked: string,
    apart: string | null = null,
  ): Promise<OpenedFile> {
    latest += 1
    const mine = latest
    const open = place()?.here() ?? null
    if (open === null) return notOpened('现在没有打开的会话')
    const named = { at: within.at, path: asked }
    const isDrafted = apart === null && hasDraft(identityOf(named))
    const moved = isDrafted ? await keeping.catchUp(named) : named
    const there = apart === null ? await lookAt(reads, named, PART_BYTES) : NOT_THERE
    const isElsewhere = there.kind === 'gone' && moved.path !== named.path
    const file = isElsewhere ? moved : named
    const answer = isElsewhere ? await lookAt(reads, file, PART_BYTES) : there
    const path = (answer.kind === 'read' && answer.value.spelled) || file.path
    if (mine !== latest) return { kind: 'overtaken' }
    const isLeft = answer.kind === 'gone' && hasDraft(identityOf(file, apart))
    if (answer.kind !== 'read' && !isLeft)
      return answer.kind === 'gone'
        ? { kind: 'not-opened', reason: '它已经不在了', isGone: true }
        : notOpened(answer.reason)
    const tab = tabFor(within, path)
    const first = answer.kind === 'read' ? answer.value : 'gone'
    const source =
      apart === null ? sourceOf(within, path, first, tab) : apartOf(within, path, apart, tab)
    const ask = drawBeside(
      tab.ask,
      () => (tab.apart === null ? given.seen(tab.file) : undefined),
      () => ({ within: tab.within, path: tab.file.path }),
    )
    const mention = () => (tab.apart === null ? mentionedFile(tab.file, tab.within.name) : null)
    const isShown = open({ source, ask, mention }) === 'opened'
    return { kind: isShown ? 'opened' : 'overtaken' }
  }

  return ({ at, name }, path, several, from, apart) =>
    show({ at, name, isNamed: several, from }, path, apart)
}
