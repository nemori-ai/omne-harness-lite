import type { EntryMetadata } from '../file-search/paged-tree.ts'
import type { Failure } from '../host-paths.ts'

export type Endpoint = Readonly<{
  root: string
  expectedRoot: string
  segments: readonly string[]
}>

export type NativeInput = Endpoint &
  Readonly<{
    operation:
      | 'read'
      | 'stat'
      | 'write'
      | 'list'
      | 'mkdir'
      | 'remove'
      | 'move'
      | 'copy'
      | 'observe'
      | 'lookup'
    observeDirectory?: true
    named: string
    path: string
    rooted: boolean
    version?: string | null
    create?: boolean
    bytes?: string
    trailingSlash?: boolean
    offset?: number
    limit?: number
    recursive?: boolean
    replace?: boolean
    targetRoot?: string
    expectedTargetRoot?: string
    targetSegments?: readonly string[]
    targetRooted?: boolean
    targetNamed?: string
  }>

export type Metadata = EntryMetadata

export type NativeReply = Readonly<{
  info: Metadata
  bytes: string
  entries: readonly Metadata[]
  next: number
  eof: boolean
  directory?: string
  targetDirectory?: string
  source?: string
}>

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function string(value: unknown): string {
  if (typeof value !== 'string') throw new Error('invalid helper string')
  return value
}

function integer(value: unknown, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum)
    throw new Error('invalid helper integer')
  return value
}

function metadata(value: unknown): Metadata {
  if (!record(value)) throw new Error('invalid helper metadata')
  const type = value['type']
  if (type !== 'file' && type !== 'directory' && type !== 'symlink')
    throw new Error('invalid helper object type')
  return {
    token: string(value['token']),
    version: string(value['version']),
    size: integer(value['size']),
    modified: integer(value['modified'], Number.MIN_SAFE_INTEGER),
    name: string(value['name']),
    type,
  }
}

function failure(value: unknown): Failure {
  switch (value) {
    case 'notFound':
    case 'notDirectory':
    case 'unresolved':
    case 'unsupported':
    case 'notAuthorized':
    case 'invalidInput':
    case 'conflict':
    case 'unavailable':
    case 'capacity':
    case 'busy':
      return value
    default:
      return 'unknown'
  }
}

/** A complete, well-formed reply is required before a child can report success. */
export function parseReply(value: unknown): NativeReply | Failure {
  if (!record(value)) return 'unknown'
  if ('failure' in value) return failure(value['failure'])
  try {
    const entries = value['entries']
    const bytes = string(value['bytes'])
    if (
      !Array.isArray(entries) ||
      typeof value['eof'] !== 'boolean' ||
      Buffer.from(bytes, 'base64').toString('base64') !== bytes
    )
      return 'unknown'
    return {
      info: metadata(value['info']),
      bytes,
      entries: entries.map(metadata),
      next: integer(value['next'], -1),
      eof: value['eof'],
      ...('targetDirectory' in value ? { targetDirectory: string(value['targetDirectory']) } : {}),
      ...('directory' in value ? { directory: string(value['directory']) } : {}),
      ...('source' in value ? { source: string(value['source']) } : {}),
    }
  } catch {
    return 'unknown'
  }
}
