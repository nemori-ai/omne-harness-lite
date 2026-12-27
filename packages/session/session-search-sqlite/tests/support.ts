import {
  SEARCHABLE_KINDS,
  SEARCH_PARTS,
  type IndexDocument,
  type JudgeSpec,
  type SearchableKind,
} from '@omne-harness/session-search'

/** Whatever row the plan names is a match: these cases are about which rows it names. */
export const EVERYTHING: JudgeSpec = {
  content: { kind: 'regex', pattern: '(?s).', caseSensitive: true },
  kinds: SEARCHABLE_KINDS,
  parts: SEARCH_PARTS,
  modelReadable: 'any',
  segment: null,
  limits: {
    maxGramsPerLiteral: 16,
    maxAlternatives: 32,
    maxLiterals: 8,
    maxLiteralLength: 256,
    maxPatternLength: 512,
    maxProgramSize: 8192,
    maxScopeSessions: 64,
  },
}

export const document = (text: string, kind: SearchableKind = 'message.user'): IndexDocument => ({
  kind,
  segment: 1,
  blocks: [{ part: 'words', text, toModel: true }],
})
