export const TOOL_FILE_COMPARERS_POINT = 'tool.file-comparers'

export type FileDifference = Readonly<{
  /** Where, as `meant` takes it. */
  at: string
  says: string
  /** Written into `meant` it goes through; without it, only putting it right does. */
  mayBeMeant: boolean
}>
type Found = Readonly<{
  changed: readonly string[]
  followed: readonly string[]
  notices: readonly string[]
  /** Places in `meant` that neither file has. */
  unknown: readonly string[]
}>
export type FileComparison =
  | (Readonly<{ kind: 'within' }> & Found)
  | (Readonly<{ kind: 'beyond'; beyond: readonly FileDifference[] }> & Found)
  | Readonly<{ kind: 'same' }>
  | Readonly<{ kind: 'broken'; faults: readonly string[] }>
  | Readonly<{ kind: 'needs-base'; because: string }>
  | Readonly<{ kind: 'new'; created?: string }>
  | Readonly<{ kind: 'not-compared'; why: string }>

export type FileCompareInput = Readonly<{
  now: Uint8Array
  base?: Uint8Array
  isNew: boolean
  meant: readonly string[]
  at: number
  signal: AbortSignal
}>

/** How files of one extension are compared, as it is put on the point `tool.file-comparers`. */
export type FileComparer = Readonly<{
  extension: string
  maxBytes: number
  /** For who calls, said in a clause: how places of such a file are written. */
  meant: string
  compare(input: FileCompareInput): Promise<FileComparison>
}>

/** `none`: nobody compares such files here. `absent`: they are meant to be compared, and nothing does now. */
export interface FileComparers {
  borrow(extension: string): 'none' | 'absent' | Omit<FileComparer, 'extension'>
}

const isText = (value: unknown): value is string => typeof value === 'string'
const areTexts = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(isText)
const isDifference = (value: unknown): value is FileDifference => {
  if (typeof value !== 'object' || value === null) return false
  const { at, says, mayBeMeant } = value as Record<string, unknown>
  return isText(at) && isText(says) && typeof mayBeMeant === 'boolean'
}

export function judgeFileComparison(value: unknown): FileComparison | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const said = value as Record<string, unknown>
  const isFound = () =>
    [said['changed'], said['followed'], said['notices'], said['unknown']].every(areTexts)
  const isRight = {
    within: isFound,
    beyond: () =>
      isFound() &&
      Array.isArray(said['beyond']) &&
      said['beyond'].length > 0 &&
      said['beyond'].every(isDifference),
    same: () => true,
    broken: () => areTexts(said['faults']),
    'needs-base': () => isText(said['because']),
    new: () => said['created'] === undefined || isText(said['created']),
    'not-compared': () => isText(said['why']),
  }
  const { kind } = said
  if (!isText(kind) || !Object.hasOwn(isRight, kind)) return undefined
  return isRight[kind as keyof typeof isRight]() ? (value as FileComparison) : undefined
}
