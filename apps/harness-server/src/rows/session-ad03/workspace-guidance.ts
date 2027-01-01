import { createHash } from 'node:crypto'
import { basename, isAbsolute, join, posix, relative, sep } from 'node:path'
import { guidanceDirectories } from '@omne-harness/request-context-contract'
import { originRef } from '@omne-harness/execution-environment-contract'
import {
  createHostFiles,
  createHostFileLookup,
} from '@omne-harness/execution-environment-host-local'
import { access } from '@omne-harness/legal-identity'
import type {
  GuidedWorkspace,
  WorkingDirectory,
  WorkspaceGuidance,
} from '@omne-harness/session-adapters'
import type { InstanceStanding, StepDirectoryInput } from '@omne-harness/session-adapters/cordis'
import { workspaceVisitsNow } from '@omne-harness/session-contract'
import { workspaceMemberTarget, WORKSPACE_KIND } from '@omne-harness/workspace-drb'

type Attached = Extract<GuidedWorkspace, { state: 'attached' }>
type Unread = NonNullable<Attached['unread']>[number]
type Lacking = Extract<GuidedWorkspace, { state: 'lacking' }>
/** `entered`: the directories of it that are attached by themselves. */
type Instance = Readonly<{
  workspace: string
  instance: string
  name: string
  entered: readonly string[]
}>

/** Every attached workspace once, where its first member is, the main one first; what is no workspace has no guidance. */
function instancesOf(
  value: Extract<WorkingDirectory, { state: 'attached' | 'drb' }>,
): readonly (Instance | Lacking)[] {
  if (value.state === 'attached') {
    const { workspace, instance, directory } = value
    return [{ workspace, instance, name: basename(directory) || directory, entered: [] }]
  }
  const members = value.places.map(place => ({
    place,
    target:
      place.state === 'usable' && place.ref?.kind === WORKSPACE_KIND
        ? workspaceMemberTarget(place.ref)
        : null,
  }))
  return members.flatMap(({ place, target }, at): readonly (Instance | Lacking)[] => {
    const { name } = place
    if (place.state !== 'usable') return [{ state: 'lacking', name, reason: place.reason }]
    if (target === null) return []
    const { workspace, instance } = target
    const same = members.filter(each => each.target?.instance === instance)
    if (same[0] !== members[at]) return []
    const entered = same.flatMap(each => ('directory' in each.place ? [each.place.directory] : []))
    return [{ workspace, instance, name, entered }]
  })
}

/** The guidance of every attached workspace the tenant still has standing in. A file that two of them reach is given where it is reached first. */
export async function readWorkspaceGuidance(
  input: StepDirectoryInput<unknown>,
  value: Extract<WorkingDirectory, { state: 'attached' | 'drb' }>,
  stands: InstanceStanding,
): Promise<WorkspaceGuidance> {
  const visits = workspaceVisitsNow(input.snapshot)
  const workspaces: GuidedWorkspace[] = []
  for (const each of instancesOf(value)) {
    if ('state' in each) {
      workspaces.push(each)
      continue
    }
    const { workspace, instance, name, entered } = each
    const visited = visits
      .filter(visit => visit.workspace === workspace && visit.instance === instance)
      .flatMap(visit => visit.directories)
    const standing = await stands({ workspace, instance })
    if (standing.kind === 'refused') {
      workspaces.push({ state: 'lacking', name, reason: standing.reason })
      continue
    }
    const root = standing.kind === 'stands' ? standing.root : entered[0]!
    const read =
      standing.kind === 'stands'
        ? await readInstance(input, standing, [...entered, ...visited])
        : unverified(standing.diagnostic)
    const given = workspaces.flatMap(filesOf)
    const sources = read.sources.filter(source => !given.includes(join(root, source.path)))
    const reach =
      standing.kind === 'stands' && standing.rules !== undefined ? { rules: standing.rules } : {}
    workspaces.push({
      state: 'attached',
      workspace,
      instance,
      root,
      name,
      ...reach,
      ...read,
      sources,
    })
  }
  return { workspaces }
}

const filesOf = (guided: GuidedWorkspace): readonly string[] =>
  guided.state === 'lacking' ? [] : guided.sources.map(({ path }) => join(guided.root, path))

type Read = Pick<Attached, 'sources' | 'absent' | 'unread'>
const unverified = (diagnostic: string): Read => ({
  sources: [],
  unread: [{ path: 'AGENTS.md', reason: 'unknown', diagnostic }],
})

async function readInstance(
  input: StepDirectoryInput<unknown>,
  { root, rootIdentity }: Readonly<{ root: string; rootIdentity?: string | undefined }>,
  active: readonly string[],
): Promise<Read> {
  if (!rootIdentity || !/^\d+:[1-9]\d*$/u.test(rootIdentity))
    return unverified('the workspace did not verify a host root object')
  const files = createHostFiles({ read: root }, rootIdentity)
  const lookup = createHostFileLookup(root, rootIdentity)
  const captured = new Map<string, Captured>()
  const sources = new Map<string, Attached['sources'][number]>()
  const absent: string[] = []
  const unread: Unread[] = []
  const directories = guidanceDirectories(root, active)
  // Each lookup can start a native helper. Bound concurrent processes and preserve ancestor-first output.
  const width = 4
  for (let offset = 0; offset < directories.length; offset += width) {
    const results = await Promise.all(
      directories.slice(offset, offset + width).map(async directory => {
        const absolute = join(directory, 'AGENTS.md')
        const path = relative(root, absolute).split(sep).join('/')
        try {
          return { path, result: await readSource(input, root, files, lookup, absolute, captured) }
        } catch (cause) {
          return { path, result: refusal('unknown', String(cause)) }
        }
      }),
    )
    for (const { path, result } of results) {
      if (result.kind === 'failed')
        unread.push({ path, reason: result.reason, diagnostic: result.diagnostic })
      else if (result.kind === 'absent') absent.push(path)
      else sources.set(result.path, { path: result.path, digest: result.digest, text: result.text })
    }
  }
  const ordered = [...sources.values()].sort((a, b) => {
    const left = posix.dirname(a.path),
      right = posix.dirname(b.path)
    if (left === right) return 0
    return left === '.' || (right !== '.' && left < right) ? -1 : 1
  })
  return { sources: ordered, absent, ...(unread.length === 0 ? {} : { unread }) }
}

type FailureReason = Unread['reason']
function refusal(reason: FailureReason, diagnostic: string) {
  return { kind: 'failed' as const, reason, diagnostic }
}
function facilityFailure(reason: string) {
  return refusal(
    reason === 'notAuthorized' ? 'denied' : reason === 'unsupported' ? 'unreadable' : 'unknown',
    reason,
  )
}

/** On the way down from the verified root there was no such directory: an entered one may be removed since, and holds no rules then. */
const isNoDirectory = (failure: string): boolean =>
  failure === 'unresolved' || failure === 'notDirectory'

type FoundFile = { object: { token: string }; size: number; directory: string }
type Captured = { file: FoundFile; result: ReturnType<typeof readBody> }

async function readSource(
  input: StepDirectoryInput<unknown>,
  root: string,
  files: ReturnType<typeof createHostFiles>,
  lookup: ReturnType<typeof createHostFileLookup>,
  path: string,
  captured: Map<string, Captured>,
) {
  const found = await lookup(path)
  if (!found.ok)
    return isNoDirectory(found.failure)
      ? { kind: 'absent' as const }
      : facilityFailure(found.failure)
  if (found.value === null) return { kind: 'absent' as const }
  const file = found.value
  const dir = relative(root, file.directory)
  if (dir === '..' || dir.startsWith('..' + sep) || isAbsolute(dir))
    return refusal('denied', 'the observed directory is outside the workspace')
  const source = posix.join(dir.split(sep).join('/'), 'AGENTS.md')
  const earlier = captured.get(source)
  if (earlier) {
    if (earlier.file.object.token !== file.object.token || earlier.file.size !== file.size)
      return refusal('unknown', 'the source changed between directory observations')
    return earlier.result
  }
  const result = readBody(input, files, path, source, file)
  captured.set(source, { file, result })
  return result
}

async function readBody(
  input: StepDirectoryInput<unknown>,
  files: ReturnType<typeof createHostFiles>,
  path: string,
  source: string,
  file: FoundFile,
) {
  const request = {
    path,
    named: file.object,
    access: access(input.principal, input.tenant),
    binding: { kind: 'host_machine' as const },
    origin: originRef(input.scope.ref),
    requestId: 'workspace-guidance',
  }
  const result = await files.read({ ...request, limitBytes: file.size + 1 })
  if (result.kind !== 'done')
    return facilityFailure(result.kind === 'rejected' ? result.reason : result.kind)
  if (!result.value.eof) return refusal('unreadable', 'incomplete file')
  const bytes = result.value.bytes
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
    return { kind: 'found' as const, path: source, digest, text }
  } catch (cause) {
    return refusal('unreadable', String(cause))
  }
}
