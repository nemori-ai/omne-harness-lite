import type { FileInformation, FileRequest, ObjectToken } from './files.ts'

/** Why one entry or line was left out, or one directory not entered, of a list or a search that went on without it. */
export type FileSkipReason =
  | 'binary'
  | 'excluded'
  | 'ignored'
  | 'link'
  | 'longLine'
  | 'nameNotUtf8'
  | 'notReadThisTime'
  | 'otherVolume'
  | 'outsideScope'
  | 'rulesUnread'
  | 'shared'
  | 'tooLarge'
  | 'unreadable'
  | 'unreadableInside'

export type FileSkips = {
  readonly why: FileSkipReason
  readonly count: number
  readonly first: readonly string[]
}

/** With a slash, a glob or a part is about the path below the start. In a part a star is any text, the rest as written. */
export type FileSearchPattern =
  | { readonly by: 'name'; readonly glob: string }
  | { readonly by: 'part'; readonly part: string }
  | { readonly by: 'text'; readonly text: string }
  | { readonly by: 'regex'; readonly regex: string }

export function nameGlob(partOrGlob: string): string {
  return /[*?[{/]/u.test(partOrGlob) ? partOrGlob : `*${partOrGlob.replaceAll('\\', '\\\\')}*`
}

/** The last entry looked at, by its path below the start, and the last line in a file not read to its end. */
export type FileSearchPosition = { readonly path: string; readonly line?: number }

export type FileSearchRequest<P> = FileRequest<P> & {
  readonly pattern: FileSearchPattern
  readonly ignoreCase?: boolean
  readonly recursive: boolean
  readonly excludeDirectories?: readonly string[]
  readonly ignoreFiles?: readonly string[]
  /** What such files say in the directories above the start, the highest first; `start` is the start below each. */
  readonly ignoreAbove?: readonly { readonly start: string; readonly text: string }[]
  readonly plainOnly?: true
  readonly after?: FileSearchPosition
  readonly limit?: number
}

export type FileSearchHit = {
  readonly path: string
  readonly object: ObjectToken
  readonly type: FileInformation['type']
  /** `readOut`: of the text read out of a file that is none itself. The number is a line of that text, and the excerpt begins as the line does. */
  readonly line?: { readonly number: number; readonly excerpt: string; readonly readOut?: true }
}

export type FileSearchEnd =
  | { readonly kind: 'complete' }
  | {
      readonly kind: 'more'
      readonly after: FileSearchPosition
      readonly stopped: 'hits' | 'entries' | 'time'
    }

export type FileSearchRejection = {
  readonly kind: 'rejected'
  readonly requestId: string
  readonly reason: 'invalidInput'
  readonly pattern: 'invalid' | 'tooLarge'
}
