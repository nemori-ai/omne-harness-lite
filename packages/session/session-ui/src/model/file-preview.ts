import type { HistoryEntry } from './content.ts'
import type { BlockSource } from './conversation.ts'
import { compareDecimal, isRecord, listOf, textOf, toPlain, type JsonTree } from './plain.ts'

export type DeliveredFile = Readonly<{ name: string; digest: string; source: BlockSource }>
export type WebTarget = Readonly<{ kind: 'web'; url: string }>
export type MissingTarget = Readonly<{ kind: 'missing'; label: string; why: Missing }>
/** What a link leads to, among the files the session delivered. */
export type LinkTarget = Readonly<{ kind: 'file'; file: DeliveredFile }> | WebTarget | MissingTarget

export type Missing = 'none' | 'several' | 'unknown' | 'reading' | 'no-source'

/** The same for every receipt of one delivered version. */
export function versionKey(file: DeliveredFile): string {
  const content = file.source.content
  const ref = isRecord(content) ? content['ref'] : null
  return JSON.stringify([
    isRecord(ref) ? ref['storage'] : null,
    isRecord(ref) ? ref['key'] : null,
    file.digest,
  ])
}

const namesVersion = (href: string): boolean => href.startsWith('#omne-file/')

function filesFromEntries(
  entries: readonly HistoryEntry[],
  includeUser: boolean,
): readonly DeliveredFile[] {
  return entries.flatMap(entry => {
    if (
      entry.kind !== 'message.assistant' &&
      entry.kind !== 'message.tool' &&
      !(includeUser && entry.kind === 'message.user')
    )
      return []
    const payload = entry.payload
    const message = isRecord(payload) ? payload['message'] : undefined
    if (!isRecord(message)) return []
    const messageId = textOf(message['id'])
    if (messageId === undefined) return []
    return listOf(message['blocks']).flatMap(content => {
      if (
        !isRecord(content) ||
        content['kind'] !== 'file' ||
        !isRecord(content['ref']) ||
        !isRecord(content['visibility']) ||
        content['visibility']['toHuman'] !== true
      )
        return []
      const name = textOf(content['name'])
      const block = textOf(content['id'])
      const ref = content['ref']
      const digest = textOf(ref['digest'])
      if (
        (!name && !includeUser) ||
        !block ||
        !digest ||
        !textOf(ref['key']) ||
        !textOf(ref['storage']) ||
        !textOf(ref['mediaType']) ||
        !textOf(ref['bytes'])
      )
        return []
      return [{ name: name || '文件', digest, source: { message: messageId, block, content } }]
    })
  })
}

export const deliveredFiles = (entries: readonly HistoryEntry[]): readonly DeliveredFile[] =>
  filesFromEntries(entries, false)

/** What the picker says under a delivered file: its size, and which version when the name repeats. */
export function fileNote(file: DeliveredFile, files: readonly DeliveredFile[]): string {
  const ref = isRecord(file.source.content) ? file.source.content['ref'] : undefined
  const count = Number(isRecord(ref) ? ref['bytes'] : undefined)
  const size = !Number.isFinite(count)
    ? ''
    : count < 1024
      ? `${String(count)} B`
      : count < 1024 * 1024
        ? `${(count / 1024).toFixed(1)} KB`
        : `${(count / 1024 / 1024).toFixed(1)} MB`
  const versions = [
    ...new Set(files.filter(item => item.name === file.name).map(item => item.digest)),
  ]
  const version = versions.length > 1 ? `第 ${String(versions.indexOf(file.digest) + 1)} 版` : ''
  return [size, version].filter(Boolean).join(' · ')
}

export function visibleFile(
  entries: readonly HistoryEntry[],
  source: BlockSource,
): DeliveredFile | undefined {
  return filesFromEntries(entries, true).find(
    file => file.source.message === source.message && file.source.block === source.block,
  )
}

function oneFile(
  files: readonly DeliveredFile[],
  label: string,
  predicate: (file: DeliveredFile) => boolean,
): LinkTarget {
  const matches = files.filter(predicate)
  const digests = new Set(matches.map(file => file.digest))
  const file = digests.size === 1 ? matches.at(-1) : undefined
  return file === undefined
    ? { kind: 'missing', label, why: digests.size > 1 ? 'several' : 'none' }
    : { kind: 'file', file }
}

const NO_FILE: LinkTarget = { kind: 'missing', label: '文件', why: 'none' }

export function previewLink(href: string, files: readonly DeliveredFile[]): LinkTarget | null {
  if (/^https?:\/\//i.test(href)) {
    try {
      const url = new URL(href)
      return url.username || url.password ? null : { kind: 'web', url: url.href }
    } catch {
      return null
    }
  }
  if (href.startsWith('#omne-file/')) {
    const pieces = href.slice('#omne-file/'.length).split('/')
    try {
      const digest = decodeURIComponent(pieces[0] ?? '')
      const name = decodeURIComponent(pieces[1] ?? '')
      return pieces.length === 2
        ? oneFile(files, name || '文件', file => file.digest === digest && file.name === name)
        : { kind: 'missing', label: name || '文件', why: 'none' }
    } catch {
      return NO_FILE
    }
  }
  if (href.startsWith('#') || (/^[a-z][\w+.-]*:/i.test(href) && !href.startsWith('file:')))
    return null
  try {
    const path = decodeURIComponent(href.replace(/^file:\/\//, '').split(/[?#]/)[0] ?? '')
    const name = path.split(/[\\/]/).at(-1)
    if (!name) return null
    return oneFile(files, name, file => file.name === path || file.name === name)
  } catch {
    return NO_FILE
  }
}

export function requestedPreviews(
  entries: readonly HistoryEntry[],
  after: string,
  through: string,
): readonly DeliveredFile[] {
  const calls = new Set<string>()
  const result: DeliveredFile[] = []
  for (const entry of entries) {
    const message = isRecord(entry.payload) ? entry.payload['message'] : undefined
    if (!isRecord(message)) continue
    let matched = false
    for (const block of listOf(message['blocks'])) {
      if (!isRecord(block)) continue
      const call = textOf(block['callId'])
      if (entry.kind === 'message.assistant' && block['kind'] === 'tool_call' && call)
        calls.add(call)
      if (entry.kind !== 'message.tool') continue
      if (block['kind'] === 'tool_result') matched = call !== undefined && calls.has(call)
      if (
        matched &&
        block['kind'] === 'file' &&
        block['presentation'] === 'preview' &&
        compareDecimal(entry.revision, after) > 0 &&
        compareDecimal(entry.revision, through) <= 0
      ) {
        const file = deliveredFiles([entry]).find(item => item.source.block === block['id'])
        if (file !== undefined) result.push(file)
      }
    }
  }
  return result
}

export function listedFiles(
  listed: readonly Readonly<{ message: string; block: string; content: JsonTree }>[],
): readonly DeliveredFile[] {
  return listed.flatMap(file => {
    const content = toPlain(file.content)
    const ref = isRecord(content) ? content['ref'] : undefined
    const name = isRecord(content) ? textOf(content['name']) : undefined
    const digest = isRecord(ref) ? textOf(ref['digest']) : undefined
    const source = { message: file.message, block: file.block, content }
    return name && digest ? [{ name, digest, source }] : []
  })
}

export function mergedFiles(
  listed: readonly DeliveredFile[],
  arrived: readonly DeliveredFile[],
): readonly DeliveredFile[] {
  const key = (file: DeliveredFile): string => `${file.source.message} ${file.source.block}`
  const known = new Set(listed.map(key))
  return [...listed, ...arrived.filter(file => !known.has(key(file)))]
}

/** The files; or that the server cannot say now; or that it will not, which leaves the page with what it holds. */
export type ListedFiles = readonly DeliveredFile[] | 'unavailable' | 'refused'

export type LinkPlan =
  | Readonly<{ kind: 'open'; target: LinkTarget }>
  | Readonly<{ kind: 'ask'; label: string }>

/** What to do with a link, given the files this page holds. The page alone settles a web address, a version it
 * holds, and a name it already holds in several versions; any other is asked of the server when there is one. */
export function linkPlan(
  href: string,
  files: readonly DeliveredFile[],
  canAsk: boolean,
): LinkPlan | null {
  const target = previewLink(href, files)
  if (target === null) return null
  const settled =
    !canAsk ||
    target.kind === 'web' ||
    (target.kind === 'file' && namesVersion(href)) ||
    (target.kind === 'missing' && target.why === 'several')
  if (settled) return { kind: 'open', target }
  return { kind: 'ask', label: target.kind === 'file' ? target.file.name : target.label }
}
