import { RUNTIME_CONTEXT_EVIDENCE_OWNER, type HistoryEntry } from '@omne-harness/session-contract'
import { callText } from './call-text.ts'
import { foldText } from './fold.ts'

/** Bump when what an entry contributes changes: an index of another version is stale. */
export const EXTRACTION_VERSION = 4

export const SEARCHABLE_KINDS = [
  'message.user',
  'message.assistant',
  'message.tool',
  'message.system_reminder',
  'message.tool_internal',
  'message.compaction',
] as const
export type SearchableKind = (typeof SEARCHABLE_KINDS)[number]

export const DEFAULT_SEARCH_KINDS: readonly SearchableKind[] = SEARCHABLE_KINDS.slice(0, 4)

const KIND_CODES: Readonly<Record<SearchableKind, string>> = {
  'message.user': 'u',
  'message.assistant': 'a',
  'message.tool': 't',
  'message.system_reminder': 's',
  'message.tool_internal': 'i',
  'message.compaction': 'c',
}

export const SEARCH_PARTS = ['words', 'thinking', 'call'] as const
export type SearchPart = (typeof SEARCH_PARTS)[number]
const PART_CODES: Readonly<Record<SearchPart, string>> = { words: 'w', thinking: 't', call: 'c' }

// Reserved code points separate and mark inside an index row and never stand in its text.
// A marker is one trigram, so a filter is one more term of the index query.
export const BLOCK_SEPARATOR = '\u0001'
const MARKER_START = '\u0002'
const MARKER_END = '\u0003'
const RESERVED = ['\u0001', '\u0002', '\u0003', '\u0004'] as const

export const kindMarker = (kind: SearchableKind): string => `${MARKER_START}k${KIND_CODES[kind]}`
export const partMarker = (part: SearchPart): string => `${MARKER_START}p${PART_CODES[part]}`
export const MODEL_MARKER = `${MARKER_START}m1`

export function isSearchableKind(kind: string): kind is SearchableKind {
  return Object.hasOwn(KIND_CODES, kind)
}

export type SearchBlock = Readonly<{ part: SearchPart; text: string; toModel: boolean }>
export type IndexDocument = Readonly<{
  kind: SearchableKind
  segment: number
  blocks: readonly SearchBlock[]
}>

type Tree = HistoryEntry['payload']

function member(tree: Tree | undefined, key: string): Tree | undefined {
  if (tree?.kind !== 'object') return undefined
  return tree.entries.find(entry => entry.key === key)?.value
}

const PARTS: Readonly<Record<string, SearchPart>> = {
  thinking: 'thinking',
  tool_call: 'call',
  tool_call_unparsed: 'call',
}

function textOf(tree: Tree, part: SearchPart): string | null {
  if (part === 'call') return callText(tree)
  const stated = member(tree, 'text') ?? member(tree, 'transcript')
  return stated?.kind === 'string' ? stated.value : null
}

const ECHOED_ANSWER = 'done Sessions '

function echoesSessions(call: string): boolean {
  const [tool, ...given] = call.split('\n', 64)
  return tool === 'Sessions' || (tool === 'Tools' && given.includes('params.name: Sessions'))
}

function blockOf(tree: Tree): SearchBlock | null {
  const kind = member(tree, 'kind')
  const part = (kind?.kind === 'string' ? PARTS[kind.value] : undefined) ?? 'words'
  const text = textOf(tree, part)
  if (text === null || text === '' || (part === 'call' && echoesSessions(text))) return null
  const toModel = member(member(tree, 'visibility'), 'toModel')
  return { part, text, toModel: toModel?.kind === 'boolean' && toModel.value }
}

const BATON_HEADER = '[OMNE_CONTINUITY_BATON_V1]'

/** Whether an entry only tells the model values as they are now: a copy, which nobody said. */
function tellsValues({ payload }: HistoryEntry): boolean {
  const owner = member(member(payload, 'source'), 'owner')
  return owner?.kind === 'string' && owner.value === RUNTIME_CONTEXT_EVIDENCE_OWNER
}

/** What an entry contributes to the search, or null: its kind has nothing to find, or no text. */
export function documentOf(entry: HistoryEntry, segmentOf: () => number): IndexDocument | null {
  if (!isSearchableKind(entry.kind) || tellsValues(entry)) return null
  const blocks = member(member(entry.payload, 'message'), 'blocks')
  if (blocks?.kind !== 'array') return null
  const found = blocks.items.map(blockOf).filter(block => block !== null)
  if (found.length === 0) return null
  if (entry.kind === 'message.tool' && found[0]!.text.startsWith(ECHOED_ANSWER)) return null
  const baton = found.some(block => block.text.trimStart().startsWith(BATON_HEADER))
  const kind = baton ? 'message.compaction' : entry.kind
  return { kind, segment: segmentOf(), blocks: found }
}

export function indexedText(block: string): string {
  let text = foldText(block)
  for (const reserved of RESERVED) text = text.replaceAll(reserved, BLOCK_SEPARATOR)
  return text
}

/** The text of one index row: the texts of the document, then its markers, each closed. */
export function documentRow(document: IndexDocument, more: readonly string[] = []): string {
  const { kind, blocks } = document
  const parts = new Set(blocks.map(block => block.part))
  const markers = [
    kindMarker(kind),
    ...[...parts].map(partMarker),
    ...(blocks.some(block => block.toModel) ? [MODEL_MARKER] : []),
    ...more,
  ]
  const text = blocks.map(block => indexedText(block.text)).join(BLOCK_SEPARATOR)
  return text + BLOCK_SEPARATOR + markers.map(marker => marker + MARKER_END).join('')
}

export function isTextGram(gram: string): boolean {
  return !RESERVED.some(reserved => gram.includes(reserved))
}
