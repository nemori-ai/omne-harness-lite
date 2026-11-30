import type { HistoryEntry } from './content.ts'
import type { BlockSource } from './conversation.ts'
import { compareDecimal, isRecord, listOf, textOf } from './plain.ts'

export type DeliveredFile = Readonly<{ name: string; digest: string; source: BlockSource }>
export type PreviewTarget =
  | Readonly<{ kind: 'file'; file: DeliveredFile }>
  | Readonly<{ kind: 'web'; url: string }>
  | Readonly<{ kind: 'missing'; label: string }>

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
        !textOf(ref['storage'])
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

function oneFile(files: readonly DeliveredFile[], predicate: (file: DeliveredFile) => boolean) {
  const matches = files.filter(predicate)
  const digests = new Set(matches.map(file => file.digest))
  return digests.size === 1 ? matches.at(-1) : undefined
}

export function previewLink(href: string, files: readonly DeliveredFile[]): PreviewTarget | null {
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
      const file =
        pieces.length === 2
          ? oneFile(files, file => file.digest === digest && file.name === name)
          : undefined
      return file === undefined
        ? { kind: 'missing', label: name || '文件' }
        : { kind: 'file', file }
    } catch {
      return { kind: 'missing', label: '文件' }
    }
  }
  if (href.startsWith('#') || (/^[a-z][\w+.-]*:/i.test(href) && !href.startsWith('file:')))
    return null
  try {
    const path = decodeURIComponent(href.replace(/^file:\/\//, '').split(/[?#]/)[0] ?? '')
    const name = path.split(/[\\/]/).at(-1)
    if (!name) return null
    const file = oneFile(files, file => file.name === path || file.name === name)
    return file === undefined ? { kind: 'missing', label: name } : { kind: 'file', file }
  } catch {
    return { kind: 'missing', label: '文件' }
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
