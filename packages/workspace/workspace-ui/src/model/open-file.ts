import type { BesideAnswer } from '@omne-harness/file-view-contract'
import type { FilePlace } from '../ports.ts'
import type { FileReads } from './file-reads.ts'
import { PART_BYTES, workspaceFileSource } from './file-source.ts'
import { nameOf, type FileRoot } from './file-tree.ts'
import type { WatchInstance } from './shared-watch.ts'

export type OpenedFile =
  | Readonly<{ kind: 'opened' }>
  /** Another was asked for meanwhile, or the session was left. */
  | Readonly<{ kind: 'overtaken' }>
  | Readonly<{ kind: 'not-opened'; reason: string }>

/** Opens a file of a root in the place where files are shown. `several`: the origin names the workspace too. */
export type FileOpener = (root: FileRoot, path: string, several: boolean) => Promise<OpenedFile>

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

export function createFileOpener(
  given: Readonly<{ reads: FileReads; watch: WatchInstance; place: () => FilePlace | undefined }>,
): FileOpener {
  const { reads, watch, place } = given
  let latest = 0
  const open: FileOpener = async (root, path, several) => {
    latest += 1
    const mine = latest
    const show = place()?.here() ?? null
    if (show === null) return notOpened('现在没有打开的会话')
    const file = { at: root.at, path }
    const answer = await reads.read(file, 0, PART_BYTES)
    if (mine !== latest) return { kind: 'overtaken' }
    if (answer.kind !== 'read')
      return notOpened(answer.kind === 'gone' ? '它已经不在了' : answer.reason)
    const openBeside = async (href: string): Promise<BesideAnswer> => {
      const beside = linkedPath(path, href)
      if (beside === null)
        return { kind: 'missing', reason: '这个链接没有指到这个工作区里的一个文件。' }
      const opened = await open(root, beside, several)
      return opened.kind === 'not-opened'
        ? { kind: 'missing', reason: `打不开 ${beside}：${opened.reason}。` }
        : { kind: 'opened' }
    }
    const source = workspaceFileSource({
      reads,
      watch,
      file,
      name: nameOf(path),
      origin: several ? `${root.name} · ${path}` : path,
      first: answer.value,
      openBeside,
    })
    return { kind: show({ source }) === 'opened' ? 'opened' : 'overtaken' }
  }
  return open
}
