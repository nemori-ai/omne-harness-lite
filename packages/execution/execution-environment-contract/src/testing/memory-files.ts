import { createHash } from 'node:crypto'
import type {
  ExpectedContent,
  FacilityOperation,
  FacilityReason,
  FileContent,
  FileContentConflict,
  FileIdentity,
  FileInformation,
  FileSystemFacility,
  HandleGeneration,
  ObjectToken,
} from '../index.ts'

export type MemoryFileSystemOptions = Readonly<{
  files?: Readonly<Record<string, string | Uint8Array>>
  directories?: readonly string[]
}>

export type MemoryFileSystem<P = unknown> = Readonly<{
  durability: 'none'
  facility: FileSystemFacility<P>
  objectToken(path: string): ObjectToken | undefined
  peek(path: string): Uint8Array | undefined
  calls: readonly Readonly<{ operation: FacilityOperation<'files'>; path: string }>[]
  close(): void
}>

type Entry = {
  readonly token: ObjectToken
  revision: number
  generation: number
  modifiedMs: number
} & (
  | { readonly type: 'file'; bytes: Uint8Array; executable: boolean }
  | { readonly type: 'directory'; readonly entries: Map<string, Entry> }
)
type Directory = Extract<Entry, { type: 'directory' }>
type File = Extract<Entry, { type: 'file' }>

type Resolution =
  | { readonly kind: 'object'; readonly entry: Entry }
  | { readonly kind: 'parent'; readonly parent: Directory; readonly name: string }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'refused'; readonly reason: 'invalidInput' | 'notAuthorized' | 'notDirectory' }
type ObjectResolution = Extract<Resolution, { kind: 'object' | 'notFound' | 'refused' }>
type ParentResolution = Extract<Resolution, { kind: 'parent' | 'notFound' | 'refused' }>

const NOT_A_NAME: ReadonlySet<string> = new Set(['', '.', '..'])

const handleKey = (handle: HandleGeneration) =>
  JSON.stringify([handle.object.token, handle.generation])

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0
const isOptionalCount = (value: number | undefined) => value === undefined || isCount(value)
const isOptionalName = (value: string | undefined) =>
  value === undefined || !(NOT_A_NAME.has(value) || value.includes('/') || value.includes('\0'))
const isOptionalLimit = (value: number | undefined) =>
  value === undefined || (isCount(value) && value > 0)

const byName = ([a]: readonly [string, Entry], [b]: readonly [string, Entry]) => (a < b ? -1 : 1)

function seedPath(path: string): Readonly<{ parents: readonly string[]; name: string }> {
  const parents = path.split('/')
  const name = parents.pop()
  if (name === undefined || path.includes('\0') || [...parents, name].some(s => NOT_A_NAME.has(s)))
    throw new TypeError(`memory file system: bad seed path ${JSON.stringify(path)}`)
  return { parents, name }
}

const contentOf = ({ bytes, executable }: File): FileContent => ({
  digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
  executable,
})

const conflicting = (requestId: string, entry: Entry): FileContentConflict => ({
  kind: 'rejected',
  requestId,
  reason: 'conflict',
  present: entry.type === 'file' ? contentOf(entry) : null,
})

function meets(entry: File, expected: ExpectedContent): boolean {
  const { digest, executable } = contentOf(entry)
  return expected.digest === digest && (expected.executable ?? executable) === executable
}

const contentChecked = { contentChecked: { kind: 'offered', by: 'exchange' } } as const

function lookUp(from: Directory, segments: readonly string[]): ObjectResolution {
  let current: Entry = from
  const parents: Directory[] = []
  for (const segment of segments) {
    if (current.type === 'file') return { kind: 'refused', reason: 'notDirectory' }
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      const up = parents.pop()
      if (!up) return { kind: 'refused', reason: 'notAuthorized' }
      current = up
      continue
    }
    const child = current.entries.get(segment)
    if (!child) return { kind: 'notFound' }
    parents.push(current)
    current = child
  }
  return { kind: 'object', entry: current }
}

type Files = FileSystemFacility<unknown>
type Refusal = Readonly<{ kind: 'rejected'; requestId: string; reason: FacilityReason }>

const keepingNothing = (
  enter: (
    operation: 'listKept' | 'readKept',
    requestId: string,
    path: string,
  ) => Refusal | undefined,
): Pick<Files, 'listKept' | 'readKept'> => ({
  listKept: async ({ requestId, path }) =>
    enter('listKept', requestId, path) ?? { kind: 'done', requestId, value: { kept: [] } },
  readKept: async ({ requestId }) =>
    enter('readKept', requestId, '') ?? { kind: 'rejected', requestId, reason: 'notFound' },
})

export function createMemoryFileSystem<P = unknown>(
  options: MemoryFileSystemOptions = {},
): MemoryFileSystem<P> {
  let clock = 0
  let tokens = 0
  let closed = false
  const issued = new Set<string>()
  const calls: { operation: FacilityOperation<'files'>; path: string }[] = []
  const newToken = (): ObjectToken => ({ token: `memory-${++tokens}` })
  const makeDirectory = (): Directory => ({
    type: 'directory',
    token: newToken(),
    revision: 1,
    generation: 0,
    modifiedMs: ++clock,
    entries: new Map(),
  })
  const makeFile = (bytes: Uint8Array, executable = false): File => ({
    type: 'file',
    token: newToken(),
    revision: 1,
    generation: 0,
    modifiedMs: ++clock,
    bytes: bytes.slice(),
    executable,
  })
  const root = makeDirectory()

  function seedDirectory(segments: readonly string[]): Directory {
    let current = root
    for (const name of segments) {
      const next = current.entries.get(name) ?? makeDirectory()
      if (next.type !== 'directory')
        throw new TypeError(`memory file system: ${JSON.stringify(name)} is a file`)
      current.entries.set(name, next)
      current = next
    }
    return current
  }
  for (const path of options.directories ?? []) {
    const { parents, name } = seedPath(path)
    seedDirectory([...parents, name])
  }
  for (const [path, content] of Object.entries(options.files ?? {})) {
    const { parents, name } = seedPath(path)
    const parent = seedDirectory(parents)
    if (parent.entries.has(name))
      throw new TypeError(`memory file system: ${JSON.stringify(path)} is given twice`)
    const seed = typeof content === 'string' ? new TextEncoder().encode(content) : content
    parent.entries.set(name, makeFile(seed))
  }

  function resolve(path: string, mode: 'object'): ObjectResolution
  function resolve(path: string, mode: 'parent'): ParentResolution
  function resolve(path: string, mode: 'object' | 'parent'): Resolution {
    if (path.startsWith('/') || path.includes('\0'))
      return { kind: 'refused', reason: 'invalidInput' }
    const segments = path.split('/')
    if (mode === 'object') return lookUp(root, segments)
    const name = segments.pop() ?? ''
    if (NOT_A_NAME.has(name)) return { kind: 'refused', reason: 'invalidInput' }
    const parent = lookUp(root, segments)
    if (parent.kind === 'refused') return parent
    if (parent.kind === 'notFound') return parent
    if (parent.entry.type !== 'directory') return { kind: 'refused', reason: 'notDirectory' }
    return { kind: 'parent', parent: parent.entry, name }
  }

  function identity(entry: Entry): FileIdentity {
    entry.generation++
    const handle = { object: { token: entry.token.token }, generation: String(entry.generation) }
    issued.add(handleKey(handle))
    return { object: { token: entry.token.token }, handle, version: `v${entry.revision}` }
  }
  function information(entry: Entry): FileInformation {
    return {
      ...identity(entry),
      type: entry.type,
      sizeBytes: entry.type === 'file' ? entry.bytes.length : 0,
      modifiedMs: entry.modifiedMs,
    }
  }
  const refuse = (requestId: string, reason: FacilityReason) =>
    ({ kind: 'rejected', requestId, reason }) as const
  const unsupported = (requestId: string) => refuse(requestId, 'unsupported')
  function enter(operation: FacilityOperation<'files'>, requestId: string, path: string) {
    if (closed) return refuse(requestId, 'closed')
    calls.push({ operation, path })
    return undefined
  }
  const isNamed = (entry: Entry, named: ObjectToken) => entry.token.token === named.token

  type Target = Readonly<{ requestId: string; path: string; named: ObjectToken | null }>
  function useObject(request: Target) {
    const found = resolve(request.path, 'object')
    if (found.kind === 'refused') return refuse(request.requestId, found.reason)
    if (request.named === null) return refuse(request.requestId, 'notAuthorized')
    if (found.kind === 'notFound') return refuse(request.requestId, 'notFound')
    if (!isNamed(found.entry, request.named)) return refuse(request.requestId, 'conflict')
    return found
  }
  function useParent(request: Target) {
    const found = resolve(request.path, 'parent')
    if (found.kind === 'refused') return refuse(request.requestId, found.reason)
    if (request.named === null) return refuse(request.requestId, 'notAuthorized')
    if (found.kind === 'notFound') return refuse(request.requestId, 'notFound')
    if (!isNamed(found.parent, request.named)) return refuse(request.requestId, 'conflict')
    return found
  }

  type WriteRequest = Parameters<FileSystemFacility<P>['write']>[0]
  function replaceWrite(request: WriteRequest) {
    const found = useObject(request)
    if (found.kind !== 'object') return found
    const { entry } = found
    if (entry.type !== 'file') return unsupported(request.requestId)
    if (request.expectedVersion !== undefined && request.expectedVersion !== `v${entry.revision}`)
      return refuse(request.requestId, 'conflict')
    const { expected } = request
    if (expected === 'absent') return refuse(request.requestId, 'invalidInput')
    if (expected !== undefined && !meets(entry, expected))
      return conflicting(request.requestId, entry)
    entry.bytes = request.bytes.slice()
    entry.executable = request.executable ?? entry.executable
    entry.revision++
    entry.modifiedMs = ++clock
    return { kind: 'done', requestId: request.requestId, value: identity(entry) } as const
  }
  function createWrite(request: WriteRequest) {
    const { requestId, expected } = request
    if (request.expectedVersion !== undefined || (expected !== undefined && expected !== 'absent'))
      return refuse(requestId, 'invalidInput')
    const found = useParent(request)
    if (found.kind !== 'parent') return found
    const { parent, name } = found
    const present = parent.entries.get(name)
    if (present !== undefined)
      return expected === undefined
        ? refuse(requestId, 'conflict')
        : conflicting(requestId, present)
    const file = makeFile(request.bytes, request.executable)
    parent.entries.set(name, file)
    parent.revision++
    parent.modifiedMs = file.modifiedMs
    return { kind: 'done', requestId: request.requestId, value: identity(file) } as const
  }

  const facility: FileSystemFacility<P> = {
    async read(request) {
      const refused = enter('read', request.requestId, request.path)
      if (refused) return refused
      if (!isOptionalCount(request.offsetBytes) || !isOptionalCount(request.limitBytes))
        return refuse(request.requestId, 'invalidInput')
      const found = useObject(request)
      if (found.kind !== 'object') return found
      const { entry } = found
      if (entry.type !== 'file') return unsupported(request.requestId)
      const offset = Math.min(request.offsetBytes ?? 0, entry.bytes.length)
      const bytes = entry.bytes.subarray(offset).slice(0, request.limitBytes)
      const next = offset + bytes.length
      const value = { ...identity(entry), bytes, nextOffsetBytes: next }
      return {
        kind: 'done',
        requestId: request.requestId,
        value: { ...value, eof: next === entry.bytes.length },
      }
    },
    async stat(request) {
      const refused = enter('stat', request.requestId, request.path)
      if (refused) return refused
      const found = useObject(request)
      if (found.kind !== 'object') return found
      const value = { ...information(found.entry), ...(request.contentChecked && contentChecked) }
      return { kind: 'done', requestId: request.requestId, value }
    },
    async write(request) {
      const refused = enter('write', request.requestId, request.path)
      if (refused) return refused
      return request.mode === 'replace' ? replaceWrite(request) : createWrite(request)
    },
    async close(request) {
      const refused = enter('close', request.requestId, request.path)
      if (refused) return refused
      const found = useObject(request)
      if (found.kind === 'rejected' && ['notFound', 'notDirectory'].includes(found.reason))
        return refuse(request.requestId, 'conflict')
      if (found.kind !== 'object') return found
      const { handle } = request
      if (!isNamed(found.entry, handle.object) || !issued.has(handleKey(handle)))
        return refuse(request.requestId, 'invalidInput')
      const closedHandle = { object: { token: handle.object.token }, generation: handle.generation }
      return { kind: 'done', requestId: request.requestId, value: { handle: closedHandle } }
    },
    async list(request) {
      const refused = enter('list', request.requestId, request.path)
      if (refused) return refused
      if (!isOptionalName(request.after) || !isOptionalLimit(request.limit))
        return refuse(request.requestId, 'invalidInput')
      const found = useObject(request)
      if (found.kind !== 'object') return found
      const { entry } = found
      if (entry.type !== 'directory') return unsupported(request.requestId)
      const { after } = request
      const children = [...entry.entries]
        .filter(([name]) => after === undefined || name > after)
        .sort(byName)
      const page = children.slice(0, request.limit)
      const entries = page.map(([name, child]) => ({ ...information(child), name }))
      const last = page.at(-1)
      const more = last !== undefined && page.length < children.length ? { next: last[0] } : {}
      const value = { directory: identity(entry), entries, skipped: [], ...more }
      return { kind: 'done', requestId: request.requestId, value }
    },
    async search(request) {
      return enter('search', request.requestId, request.path) ?? unsupported(request.requestId)
    },
    async mkdir(request) {
      return enter('mkdir', request.requestId, request.path) ?? unsupported(request.requestId)
    },
    async remove(request) {
      return enter('remove', request.requestId, request.path) ?? unsupported(request.requestId)
    },
    ...keepingNothing(enter),
    async move(request) {
      return enter('move', request.requestId, request.path) ?? unsupported(request.requestId)
    },
    async copy(request) {
      return enter('copy', request.requestId, request.path) ?? unsupported(request.requestId)
    },
    async commitBatch(request) {
      return enter('commitBatch', request.requestId, '') ?? unsupported(request.requestId)
    },
    async recoverBatch(request) {
      return enter('recoverBatch', request.requestId, '') ?? unsupported(request.requestId)
    },
  }

  return {
    durability: 'none',
    facility,
    objectToken(path) {
      const found = resolve(path, 'object')
      return found.kind === 'object' ? { token: found.entry.token.token } : undefined
    },
    peek(path) {
      const found = resolve(path, 'object')
      return found.kind === 'object' && found.entry.type === 'file'
        ? found.entry.bytes.slice()
        : undefined
    },
    calls,
    close() {
      closed = true
    },
  }
}
