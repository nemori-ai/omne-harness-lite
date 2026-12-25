import type { LineSpan } from '@omne-harness/line-changes'
import type { FileContent } from './content.ts'

export type MergeRequest = Readonly<{ base: FileContent; draft: FileContent; now: FileContent }>

export type MergePlace = Readonly<{ base: LineSpan; draft: LineSpan; now: LineSpan }>

/** `both`: the same change on both sides. */
export type MergeChange = MergePlace & Readonly<{ by: 'draft' | 'now' | 'both' }>

/** What stands in no place is the same in every content. */
export type MergeAnswer =
  | Readonly<{ kind: 'merged'; content: FileContent; changes: readonly MergeChange[] }>
  | Readonly<{
      kind: 'overlapping'
      overlaps: readonly MergePlace[]
      changes: readonly MergeChange[]
    }>
  | Readonly<{ kind: 'unmerged'; reason: string }>
