import { createHash } from 'node:crypto'
import {
  bindDirectoryPath,
  type Bound,
  type Json,
  type OperationSource,
  type OperationSpec,
} from '@omne-harness/drb-contract'

export type JsonObject = { readonly [key: string]: Json }

export const REFUSED = {
  empty: 'path is empty',
  nul: 'path has a NUL character',
  absolute: 'path is absolute; give it relative to this member',
  outside: 'path leaves this member by ..',
  'scope-root': 'path names the root of this member itself',
} as const

const text = { type: 'string' }
const count = { type: 'integer', minimum: 0 }
const positive = { type: 'integer', minimum: 1 }
const pathField = {
  type: 'string',
  description: 'Relative to the directory of this member.',
}

type Shape = Readonly<{
  name: string
  summary: string
  command: string
  /** True: it creates or changes a file in place, so only a member to edit has it. */
  changes?: true
  /** False: a path left out means the directory of the member itself. */
  pathRequired: boolean
  fields: Readonly<Record<string, object>>
  required: readonly string[]
  fixed?: JsonObject
  conditions?: readonly string[]
}>

const SHAPES: readonly Shape[] = [
  {
    name: 'find',
    summary:
      'Find names or lines of files under this member; next tells when more is left and is given as after to go on, skipped what was left out.',
    command: 'find',
    pathRequired: false,
    fields: {
      pattern: text,
      match: { enum: ['name', 'content', 'regex'] },
      recursive: { type: 'boolean' },
      after: text,
      limit: positive,
    },
    required: ['pattern', 'match'],
  },
  {
    name: 'list',
    summary:
      'List the entries of a directory under this member; next tells when more is left and is given as after to go on.',
    command: 'list',
    pathRequired: false,
    fields: { after: text, limit: positive },
    required: [],
  },
  {
    name: 'read',
    summary:
      'Read a UTF-8 text file under this member, with its version; next_offset_bytes and eof tell when the file goes on.',
    command: 'read',
    pathRequired: true,
    fields: { offset_bytes: count, limit_bytes: positive },
    required: [],
  },
  {
    name: 'create',
    summary: 'Create a new UTF-8 text file under this member.',
    command: 'write',
    changes: true,
    pathRequired: true,
    fields: { text, parents: { type: 'boolean' } },
    required: ['text'],
    fixed: { mode: 'create' },
  },
  {
    name: 'replace',
    summary: 'Replace a file under this member, only at the version read before.',
    command: 'write',
    changes: true,
    pathRequired: true,
    fields: { text, expected_version: text },
    required: ['text', 'expected_version'],
    fixed: { mode: 'replace' },
    conditions: ['expected_version'],
  },
]

export const refuse = (reason: string) => ({ ok: false, reason }) as const
export const isObject = (value: Json): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function bindShape(shape: Shape, root: string, input: Json): Bound {
  if (!isObject(input)) return refuse('the input is an object of named fields')
  const unknown = Object.keys(input).filter(key => key !== 'path' && !(key in shape.fields))
  if (unknown.length > 0) return refuse(`${shape.name} has no field ${unknown.join(', ')}`)
  const missing = shape.required.filter(key => input[key] === undefined)
  if (missing.length > 0) return refuse(`${shape.name} needs ${missing.join(', ')}`)
  const path = input['path']
  if (path === undefined) {
    if (shape.pathRequired) return refuse(`${shape.name} needs path`)
    return { ok: true, arguments: { ...input, ...shape.fixed, path: root } }
  }
  if (typeof path !== 'string') return refuse('path is text')
  const bound = bindDirectoryPath(root, path)
  if (!bound.ok) return refuse(REFUSED[bound.reason])
  return { ok: true, arguments: { ...input, ...shape.fixed, path: bound.path } }
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/u
const nameField = {
  type: 'string',
  description: 'The name of what is kept, relative to this member: poster.md, or a/poster.md.',
}

/** A name split where the time of a version goes: before the extension of its last segment; a leading dot starts none. */
function parts(name: string): readonly [stem: string, extension: string] {
  const dot = name.lastIndexOf('.')
  return dot <= name.lastIndexOf('/') + 1 ? [name, ''] : [name.slice(0, dot), name.slice(dot)]
}

export function versionName(name: string, at: string): string {
  const [stem, extension] = parts(name)
  return `${stem}-${at.slice(0, 19).replaceAll('-', '').replaceAll(':', '')}Z${extension}`
}

const namedIn = (input: JsonObject, allowed: readonly string[], op: string): string | null => {
  const unknown = Object.keys(input).filter(key => !allowed.includes(key))
  if (unknown.length > 0) return `${op} has no field ${unknown.join(', ')}`
  return typeof input['name'] === 'string' ? null : `${op} needs name`
}

function keepAt(root: string, name: string, at: string, text: string): Bound {
  const placed = bindDirectoryPath(root, versionName(name, at))
  if (!placed.ok) return refuse(REFUSED[placed.reason])
  const digest = createHash('sha256')
    .update(JSON.stringify([placed.path, text]))
    .digest('hex')
  return {
    ok: true,
    arguments: { path: placed.path, text, mode: 'create', parents: true },
    request: `keep:${digest}`,
  }
}

const TOO_LONG =
  'the file is longer than one read gives, so it cannot be kept whole from here; read it in parts and keep with text'

type Keeping = Readonly<{ name: string; when: string; text?: string; from?: OperationSource }>

const whenOf = (at: Json | undefined, now: () => string): string | null => {
  if (at === undefined) return now()
  return typeof at === 'string' && INSTANT.test(at) ? at : null
}

function contentOf(text?: Json, from?: Json): Pick<Keeping, 'text' | 'from'> | string {
  if (text !== undefined && from !== undefined) return 'keep takes text or from, not both'
  if (typeof text === 'string') return { text }
  if (text !== undefined) return 'text is text'
  if (from === undefined) return 'keep needs text, or from: a file of another member of this DRB'
  const source = isObject(from) ? from : {}
  const { member, path } = source
  if (typeof member !== 'string' || typeof path !== 'string' || Object.keys(source).length !== 2)
    return 'from is {member, path}: a member of this DRB and a file under it'
  return { from: { member, operation: 'read', input: { path } } }
}

/** What a keep asks for, or why it is not one. */
function keepingOf(now: () => string, input: Json): Keeping | string {
  if (!isObject(input)) return 'the input is an object of named fields'
  const wrong = namedIn(input, ['name', 'text', 'from', 'at'], 'keep')
  if (wrong !== null) return wrong
  const { name, text, from, at } = input as { name: string; text?: Json; from?: Json; at?: Json }
  const when = whenOf(at, now)
  if (when === null) return 'at is an instant, as 2026-12-02T09:00:00.000Z'
  const content = contentOf(text, from)
  return typeof content === 'string' ? content : { name, when, ...content }
}

function bindKeep(root: string, now: () => string, input: Json, given?: Json): Bound {
  const keeping = keepingOf(now, input)
  if (typeof keeping === 'string') return refuse(keeping)
  const { name, when, text } = keeping
  if (text !== undefined) return keepAt(root, name, when, text)
  const placed = keepAt(root, name, when, '')
  if (!placed.ok) return placed
  if (given === undefined) return refuse('the file from is taken of has not been read')
  const read = isObject(given) ? given : {}
  if (typeof read['text'] !== 'string') return refuse('the member read gave no text')
  return read['eof'] === true ? keepAt(root, name, when, read['text']) : refuse(TOO_LONG)
}

/** The read a keep with `from` waits on; null when the keep needs none or would be refused as it is. */
function sourceOfKeep(root: string, now: () => string, input: Json): OperationSource | null {
  const keeping = keepingOf(now, input)
  if (typeof keeping === 'string' || keeping.from === undefined) return null
  return keepAt(root, keeping.name, keeping.when, '').ok ? keeping.from : null
}

function bindVersions(root: string, input: Json): Bound {
  if (!isObject(input)) return refuse('the input is an object of named fields')
  const wrong = namedIn(input, ['name', 'after', 'limit'], 'versions')
  if (wrong !== null) return refuse(wrong)
  const { name, ...page } = input as { name: string } & JsonObject
  const placed = bindDirectoryPath(root, name)
  if (!placed.ok) return refuse(REFUSED[placed.reason])
  const [stem] = parts(placed.path)
  const slash = stem.lastIndexOf('/')
  const pattern = `${stem.slice(slash + 1).replaceAll(/[\\*?[{]/gu, '\\$&')}-*`
  return { ok: true, arguments: { ...page, path: stem.slice(0, slash), pattern, match: 'name' } }
}

const KEEP = 'keep'
const versioning = (root: string, now: () => string): readonly OperationSpec[] => [
  {
    name: KEEP,
    summary:
      'Keep one version: a new file named by name with the time before its extension; nothing kept is replaced. Give text, or from {member, path} to take a file of another member of this DRB.',
    parameters: {
      type: 'object',
      properties: {
        name: nameField,
        text,
        from: {
          type: 'object',
          properties: { member: text, path: text },
          required: ['member', 'path'],
          additionalProperties: false,
        },
        at: { type: 'string', description: 'The instant this version is of. Left out: now.' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    target: { tool: 'Files', command: 'write' },
    bind: (input, _scope, given) => bindKeep(root, now, input, given),
    source: input => sourceOfKeep(root, now, input),
    effect: 'internal',
  },
  {
    name: 'versions',
    summary:
      'List the versions kept under a name: the files named by it with a time, in its directory; next tells when more is left and is given as after to go on.',
    parameters: {
      type: 'object',
      properties: { name: nameField, after: text, limit: positive },
      required: ['name'],
      additionalProperties: false,
    },
    target: { tool: 'Files', command: 'find' },
    bind: input => bindVersions(root, input),
    effect: 'internal',
  },
]

export type MemberUse = 'edits' | 'keeps' | 'reads'
export type FileOptions = Readonly<{ use: MemberUse; now(): string }>

/** The operations of one workspace member, each handed to the file tool with paths bound under `root`. */
export function fileOperations(root: string, options: FileOptions): readonly OperationSpec[] {
  const { use, now } = options
  const shapes = SHAPES.filter(shape => use === 'edits' || shape.changes !== true)
  const plain = shapes.map<OperationSpec>(shape => ({
    name: shape.name,
    summary: shape.summary,
    parameters: {
      type: 'object',
      properties: { path: pathField, ...shape.fields } as JsonObject,
      required: [...(shape.pathRequired ? ['path'] : []), ...shape.required],
      additionalProperties: false,
    },
    target: { tool: 'Files', command: shape.command },
    bind: input => bindShape(shape, root, input),
    effect: 'internal',
    ...(shape.conditions === undefined ? {} : { conditions: shape.conditions }),
  }))
  const versions = versioning(root, now).filter(each => use !== 'reads' || each.name !== KEEP)
  return [...plain, ...versions]
}
