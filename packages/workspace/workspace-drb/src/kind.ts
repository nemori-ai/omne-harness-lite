import { basename, isAbsolute, join, relative, sep } from 'node:path'
import {
  settledOnWake,
  bindDirectoryPath,
  NO_CONTRIBUTION,
  type Asker,
  type Availability,
  type Contribution,
  type DirectoryRoot,
  type Json,
  type Named,
  type OperationSpec,
  type Resolved,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import {
  instanceId,
  relativePath,
  ROOT_PATH,
  type InstanceId,
  type Read,
  type RelativePath,
  type Verification,
} from '@omne-harness/workspace-contract'
import { conventionOperations, type ConventionBrought } from './convention-operations.ts'
import { fileOperations, type MemberUse } from './operations.ts'

export const WORKSPACE_KIND = 'workspace'

export type FileReach = Readonly<{
  read?: string | readonly string[]
  write?: string | readonly string[]
}>

export type SourcesKept = Readonly<{
  except?: Readonly<{ write: readonly Readonly<{ root: string; below: 'all'; instead: string }>[] }>
}>

export function sourcesKept(copy: string, copiedFrom: readonly string[] = []): SourcesKept {
  if (copiedFrom.length === 0) return {}
  return {
    except: { write: copiedFrom.map(root => ({ root, below: 'all' as const, instead: copy })) },
  }
}

export type PlaceAnswer =
  | Read<Readonly<{ directory: string; files: FileReach }>>
  | Readonly<{ kind: 'linked'; leads: string | null }>

/** Where a directory is: in which instance, and the way there from its root, null for the root itself. */
export type PlaceInInstance = Readonly<{
  workspace: string
  instance: InstanceId
  directory: string | null
}>

/** What the workspace kind asks of the workspace domain. Each is asked in the asker's name, now. */
export type WorkspaceMemberPorts = Readonly<{
  /** The innermost registered instance a directory that stands is in, by where the path really leads. Null: there is no such directory, or none of the asker's instances holds it; which of the two is not told. */
  locate(asker: Asker, path: string): Promise<Read<PlaceInInstance | null>>
  verify(
    asker: Asker,
    at: Readonly<{ workspace: string; instance: InstanceId }>,
  ): Promise<Verification>
  /** Where `root`, a directory under the instance's `instance`, is, and how far the asker's file requests reach when a session works there. `linked`: a link stands on the way to it, which is not followed; `leads`: where it leads, null when that cannot be told or is outside. */
  place(asker: Asker, root: string, instance: string): Promise<PlaceAnswer>
  brought(
    asker: Asker,
    at: Readonly<{ workspace: string; instance: InstanceId }>,
    directory: RelativePath,
  ): Promise<ConventionBrought | null>
  /** The instant a version kept now is of. */
  now(): string
}>

export type WorkspaceMemberTarget = Readonly<{
  workspace: string
  instance: InstanceId
  directory: string | null
  use: MemberUse
}>

type Look =
  | Readonly<{
      state: 'ready'
      target: WorkspaceMemberTarget
      root: string
      instance: string
      kept: SourcesKept
    }>
  | Readonly<{ state: 'missing'; target: WorkspaceMemberTarget; reason: string }>
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

const NOT_FOUND = 'no such workspace instance, or you may not see it'
const WRITTEN =
  'the directory of a workspace, or one under it, as its absolute path: {"kind":"workspace","identity":"/work/site/drafts","scope":{"readonly":true}}. Leave scope out to write there too; readonly: true makes it one to read and not to write, keeps: true one that only keeps versions (nothing in it is created or changed any other way), never both. show gives it back by its ids, which are taken as well: {"kind":"workspace","identity":"wsp_…","scope":{"instance":"wsi_…","directory":"drafts"}}'
const NO_PLACE =
  'give the absolute path of a directory that is there, in a workspace of yours. Only the person adds a directory as a workspace: ask them to choose it for this session'

function useOf(keeps: Json | undefined, readonly: Json | undefined): MemberUse | null {
  if (keeps === undefined && readonly === undefined) return 'edits'
  if (keeps === true && readonly === undefined) return 'keeps'
  return readonly === true && keeps === undefined ? 'reads' : null
}

/** A path written for the ids: what it is in is looked up, and the rest of the scope stays as it is. Ids are taken as they are. */
async function namedBy(
  ports: WorkspaceMemberPorts,
  ref: ResourceRef,
  asker: Asker,
): Promise<Named> {
  if (!isAbsolute(ref.identity)) return { state: 'named', ref }
  const none: Named = { state: 'not-found', next: NO_PLACE }
  const { scope = {} } = ref
  if (typeof scope !== 'object' || scope === null || Array.isArray(scope)) return none
  const { instance, directory, ...rest } = scope as Readonly<Record<string, Json>>
  if (instance !== undefined || !isInside(directory)) return none
  const place = await ports.locate(asker, join(ref.identity, directory ?? '.'))
  if (place.kind === 'unavailable') return { state: 'basis-unavailable', reason: place.diagnostic }
  if (place.value === null) return none
  const { workspace, instance: found, directory: below } = place.value
  const at = below === null ? { instance: found } : { instance: found, directory: below }
  return { state: 'named', ref: { kind: ref.kind, identity: workspace, scope: { ...at, ...rest } } }
}

const isInside = (directory: Json | undefined): directory is string | undefined =>
  directory === undefined || (typeof directory === 'string' && bindDirectoryPath('.', directory).ok)

/** The scope is `{ instance, directory?, keeps? | readonly? }`: anything else names no member. */
export function workspaceMemberTarget(ref: ResourceRef): WorkspaceMemberTarget | null {
  const scope = ref.scope
  if (typeof scope !== 'object' || scope === null || Array.isArray(scope)) return null
  const { instance, directory, keeps, readonly, ...rest } = scope as Readonly<Record<string, Json>>
  const use = useOf(keeps, readonly)
  const id = instanceId(instance)
  if (Object.keys(rest).length > 0 || use === null || id === null) return null
  const head = { workspace: ref.identity, instance: id, use }
  if (directory === undefined) return { ...head, directory: null }
  if (typeof directory !== 'string' || !bindDirectoryPath('.', directory).ok) return null
  return { ...head, directory }
}

function rootOf(verified: string, directory: string | null): string {
  if (directory === null) return verified
  const bound = bindDirectoryPath(verified, directory)
  if (!bound.ok) throw new TypeError('a directory that bound once binds again')
  return bound.path
}

function rootFor(
  written: string,
  use: MemberUse,
  directory: string,
  { read, write }: FileReach,
  kept: SourcesKept,
): DirectoryRoot {
  const reads = { ...(read === undefined ? {} : { read }), ...kept }
  const head = { directory, name: basename(written) || written }
  if (use === 'reads') return { ...head, writable: false, scope: { ...reads, write: [] } }
  if (write === undefined) return { ...head, writable: true, scope: reads }
  return { ...head, writable: write.length > 0, scope: { ...reads, write } }
}

const failed = (error: unknown) =>
  `the workspace could not be asked: ${error instanceof Error ? error.message : 'it threw'}`

const linkedText = (root: string, leads: string | null) =>
  leads === null
    ? `${root} goes through a link, which is not followed`
    : `${root} goes through a link, which is not followed; it leads to ${leads}: attach that one`

async function lookAt(ports: WorkspaceMemberPorts, ref: ResourceRef, asker: Asker): Promise<Look> {
  const target = workspaceMemberTarget(ref)
  if (target === null) return { state: 'not-found' }
  const verified = await ports
    .verify(asker, { workspace: target.workspace, instance: target.instance })
    .catch((error: unknown) => ({ kind: 'thrown', reason: failed(error) }) as const)
  switch (verified.kind) {
    case 'attachable':
      return {
        state: 'ready',
        target,
        root: rootOf(verified.directory, target.directory),
        instance: verified.directory,
        kept: sourcesKept(verified.directory, verified.copiedFrom),
      }
    case 'instance-unavailable':
      return { state: 'missing', target, reason: verified.reason }
    case 'not-permitted':
      return { state: 'not-found' }
    case 'unavailable':
      return { state: 'basis-unavailable', reason: verified.diagnostic }
    case 'thrown':
      return { state: 'basis-unavailable', reason: verified.reason }
  }
}

function resolved(look: Look): Resolved {
  if (look.state === 'not-found' || look.state === 'basis-unavailable') return look
  return {
    state: 'found',
    title: `${look.target.workspace} (${look.target.instance})`,
    describe: look.state === 'ready' ? `目录 ${look.root}` : '这个实例现在不在',
    ...(look.state === 'ready' && look.kept.except !== undefined ? { bars: true } : {}),
  }
}

function available(look: Look): Availability {
  switch (look.state) {
    case 'ready':
      return { state: 'ready' }
    case 'missing':
      return {
        state: 'missing',
        condition: `the instance is not available: ${look.reason}`,
        next: 'make the instance available again, or name another instance of the workspace',
      }
    case 'not-found':
      return { state: 'unavailable', reason: NOT_FOUND }
    case 'basis-unavailable':
      return look
  }
}

/** A throw is how the protocol hears that a question whose answer has no such state could not be answered. */
function usable(look: Look): Extract<Look, { state: 'ready' }> | string {
  if (look.state === 'basis-unavailable') throw new Error(look.reason)
  if (look.state === 'ready') return look
  return look.state === 'missing' ? `the instance is not available: ${look.reason}` : NOT_FOUND
}

type Ready = Extract<Look, { state: 'ready' }>

async function pathOnDisk(
  ports: WorkspaceMemberPorts,
  { target, root, instance }: Ready,
  asker: Asker,
): Promise<RelativePath | null> {
  if (target.directory === null) return ROOT_PATH
  const place = await ports.place(asker, root, instance)
  if (place.kind !== 'read') return null
  return relativePath(relative(instance, place.value.directory).split(sep).join('/') || ROOT_PATH)
}

async function broughtTo(
  ports: WorkspaceMemberPorts,
  look: Ready,
  asker: Asker,
  files: readonly OperationSpec[],
): Promise<readonly OperationSpec[]> {
  try {
    const directory = await pathOnDisk(ports, look, asker)
    if (directory === null) return []
    const { workspace, instance } = look.target
    const brought = await ports.brought(asker, { workspace, instance }, directory)
    return brought === null ? [] : conventionOperations(brought, { instance, directory }, files)
  } catch {
    return []
  }
}

/** The DRB resource kind `workspace`: an instance of a workspace, or a directory under it. */
export function createWorkspaceKind(ports: WorkspaceMemberPorts): ResourceKind {
  const optionsOf = (target: WorkspaceMemberTarget) => ({
    use: target.use,
    now: () => ports.now(),
  })
  return {
    title: '工作区的目录',
    directory: true,
    reference: WRITTEN,
    named: (ref, asker) => namedBy(ports, ref, asker),
    resolve: async (ref, asker) => resolved(await lookAt(ports, ref, asker)),
    async availability(ref, asker) {
      const look = await lookAt(ports, ref, asker)
      if (look.state !== 'ready' || look.target.directory === null) return available(look)
      const place = await ports.place(asker, look.root, look.instance)
      return place.kind === 'linked'
        ? { state: 'unavailable', reason: linkedText(look.root, place.leads) }
        : available(look)
    },
    async operations(ref, _role, asker) {
      const look = usable(await lookAt(ports, ref, asker))
      if (typeof look === 'string') return { state: 'unsupported', reason: look }
      const files = fileOperations(look.root, optionsOf(look.target))
      return {
        state: 'supported',
        value: [...files, ...(await broughtTo(ports, look, asker, files))],
      }
    },
    changes: async () => ({
      state: 'query-only',
      how: 'list and read read it again; the workspace does not watch its directories',
    }),
    async contributes(ref, asker): Promise<Contribution> {
      const look = usable(await lookAt(ports, ref, asker))
      if (typeof look === 'string') return NO_CONTRIBUTION
      const place = await ports.place(asker, look.root, look.instance)
      if (place.kind === 'linked') return NO_CONTRIBUTION
      if (place.kind !== 'read') throw new Error(place.diagnostic)
      const { directory, files } = place.value
      const { workspace, instance } = look.target
      return {
        roots: [
          {
            ...rootFor(look.root, look.target.use, directory, files, look.kept),
            ...(directory === look.instance ? {} : { within: look.instance }),
          },
        ],
        layer: [
          {
            key: `workspace:${workspace}:${instance}`,
            source: { kind: 'workspace', workspace, instance },
          },
        ],
      }
    },
    async settle(ref, event, _drb, asker) {
      return event === 'wake'
        ? settledOnWake(available(await lookAt(ports, ref, asker)))
        : { state: 'done' }
    },
  }
}
