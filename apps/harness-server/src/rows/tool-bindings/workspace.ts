import { randomUUID } from 'node:crypto'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { access, type Access, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { pinnedFiles, pinnedRoots, type FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import {
  LOCAL_SETTINGS,
  ROOT_PATH,
  SHARED_SETTINGS,
  conventionName,
  instanceId,
  relativePath,
  type ChangeAuthor,
  type ConventionHere,
  type DeclareAnswer,
  type DeclareAsked,
  type DirectorySaid,
  type InstanceAt,
  type NotDeclaredReason,
  type NotReached,
  type RelativePath,
  type SettingsFile,
  type WorkspaceConventions,
  type WriteName,
} from '@omne-harness/workspace-contract'
import { workspaceConventionsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import {
  attachConventions,
  lendConventions,
  type BoundConventions,
  type ConventionStands,
  type ConventionStop,
  type DescribedConventions,
} from '@omne-harness/workspace-tools'
import { pinnedRoot } from '../tool-runtime/pinned-root.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { stepInstancesOf } from '../workspace/step-instances.ts'
import { agentAuthor } from '../workspace/tool-changes.ts'
import { mayWriteIn } from './workspace-directory.ts'

type Request = Pick<FixedToolRequest, 'directory'>
type Place = Readonly<{
  kind: 'at'
  root: string
  at: InstanceAt & Readonly<{ path: RelativePath }>
  mayWrite(into: SettingsFile): Promise<boolean>
}>

const FILES = { shared: SHARED_SETTINGS, local: LOCAL_SETTINGS } as const
const unavailable = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const
const closed = (why: string, besides = false) => ({ kind: 'closed', why, besides }) as const

function deepestOver<W extends Readonly<{ root: string }>>(workspaces: readonly W[], path: string) {
  return workspaces
    .map(workspace => ({ workspace, below: relative(workspace.root, path) }))
    .filter(({ below }) => !isAbsolute(below) && below.split(sep)[0] !== '..')
    .toSorted((one, other) => other.workspace.root.length - one.workspace.root.length)[0]
}

/** Which attached instance a directory lies in, by the paths the session was told; the deepest root when one holds another. */
export function conventionPlaceOf(
  { directory }: Request,
  written: string,
): Place | Extract<ConventionStop, { kind: 'outside' }> {
  const read = pinnedRoots(directory)
  const given = read.kind === 'read' ? read.roots.map(pinnedRoot) : []
  const workspaces = given.flatMap(root => (root?.workspace ? [root.workspace] : []))
  const outside = { kind: 'outside', roots: workspaces.map(({ root }) => root) } as const
  if (directory === undefined || (directory.path === null && !isAbsolute(written))) return outside
  const path = directory.path === null ? written : resolve(directory.path, written)
  const within = deepestOver(workspaces, path)
  const instance = within && instanceId(within.workspace.instance)
  if (!within || !instance) return outside
  const { id: workspace, root } = within.workspace
  const below = within.below === '' ? ROOT_PATH : relativePath(within.below.split(sep).join('/'))
  if (below === null) return outside
  return {
    kind: 'at',
    root,
    at: { workspace, instance, path: below },
    mayWrite: into => mayWriteIn({ path: root, files: pinnedFiles(directory) }, FILES[into]),
  }
}

function notReached(answer: NotReached): ConventionStop {
  switch (answer.kind) {
    case 'not-permitted':
      return closed('this session may not work in that workspace any more')
    case 'instance-unavailable':
      return closed(`the workspace cannot be used now (${answer.reason})`)
    case 'unavailable':
      return unavailable(`the workspace: ${answer.diagnostic}`)
  }
}

function notDeclared(why: NotDeclaredReason, into: SettingsFile): ConventionStop {
  const file = FILES[into]
  const isShared = into === 'shared'
  switch (why.kind) {
    case 'conflict':
      return { kind: 'busy', file }
    case 'unreadable':
      return why
    case 'file-refused':
      return closed(`${why.file} is not read (${why.refused})`, isShared)
    case 'not-editable':
      return closed(`${why.file} is not laid out so that one line can be put in`, isShared)
    case 'overridden':
      return closed(`${LOCAL_SETTINGS} says something else of it, and goes first`, isShared)
    case 'refused':
      return why.reason === 'absent' || why.reason === 'not-a-directory' || why.reason === 'is-link'
        ? { kind: 'not-a-directory' }
        : closed(`${file} cannot be written (${why.reason})`, isShared)
    case 'full':
      return closed(`there is no room to write ${file} (${why.room.what})`)
    case 'unavailable':
      return unavailable(`${file} cannot be written now`)
  }
}

function undone(
  answer: Exclude<DeclareAnswer, { kind: 'declared' }>,
  into: SettingsFile,
): ConventionStop {
  switch (answer.kind) {
    case 'not-declared':
      return notDeclared(answer.why, into)
    case 'unknown':
      return { kind: 'unknown', file: FILES[into] }
    case 'forgotten':
    case 'ahead':
      return unavailable('the clock of this machine was set back')
    case 'not-installed':
      return closed('it was not installed')
    default:
      return notReached(answer)
  }
}

function standsAs({ standing, stocked }: ConventionHere): ConventionStands {
  switch (standing.kind) {
    case 'in-effect':
      return {
        kind: 'in-effect',
        says: standing.interpretation.says,
        skill: standing.interpretation.skill,
      }
    case 'not-installed':
      return { kind: 'not-installed', stocked }
    case 'conflict':
      return { kind: 'conflict', by: standing.by }
    case 'uninterpreted':
      return { kind: 'untold', reason: standing.reason }
  }
}

/** What to do so that the directory is not declared so any more: nothing where the file asked for does not say it. */
function clearingOf(
  { shared, local }: DirectorySaid,
  into: SettingsFile | undefined,
): DeclareAsked | null {
  const install = null
  const file = into ?? (local ? 'local' : 'shared')
  const said = file === 'local' ? local : shared
  if (said) return { act: 'withdraw', convention: said, into: file, install }
  return into === 'local' && local === undefined && shared
    ? { act: 'not-here', convention: shared, into, install }
    : null
}

/** What the other file says of the directory, which counts once this one says it no more. */
function stillSaid({ shared, local }: DirectorySaid, cleared: SettingsFile) {
  const [convention, file] =
    cleared === 'local' ? [shared, SHARED_SETTINGS] : [local, LOCAL_SETTINGS]
  return convention ? { convention, file } : null
}

export type ConventionBindingPorts = Readonly<{
  access: Access<unknown>
  conventions(): Pick<WorkspaceConventions<unknown>, 'of' | 'declare'> | undefined
  name(): WriteName
  by: ChangeAuthor
}>

const ABSENT = unavailable('what is declared in the workspace cannot be asked about now')

async function saidAt(
  { access: asker, conventions }: Pick<ConventionBindingPorts, 'access' | 'conventions'>,
  { at }: Place,
): Promise<DirectorySaid | ConventionStop> {
  const said = await conventions()?.of(asker, at)
  if (said === undefined) return ABSENT
  if (said.kind === 'read') return said
  return said.kind === 'unreadable' || said.kind === 'file-refused'
    ? notDeclared(said, 'local')
    : notReached(said)
}

/** The declaring of a person, asked for by an agent: in the workspaces its call was pinned to, and only where that call may write. */
export function boundConventions(
  request: Request,
  ports: ConventionBindingPorts,
): BoundConventions {
  const { access: asker, conventions, name, by } = ports

  async function declare({ at, mayWrite }: Place, asked: DeclareAsked) {
    const { into } = asked
    if (!(await mayWrite(into))) return closed(`this session may not write ${FILES[into]} there`)
    const answer = await conventions()?.declare(asker, at, name(), asked, by)
    if (answer === undefined) return ABSENT
    return answer.kind === 'declared' ? answer : undone(answer, into)
  }

  return {
    async set({ directory, convention: text, into = 'shared' }) {
      const place = conventionPlaceOf(request, directory)
      if (place.kind === 'outside') return place
      const convention = conventionName(text)
      if (convention === null) return { kind: 'not-a-name' }
      const answer = await declare(place, { act: 'follow', convention, into, install: null })
      if (answer.kind !== 'declared') return answer
      const said = await saidAt(ports, place).catch(() => ABSENT)
      const { path, here } = said.kind === 'read' ? said : { path: place.at.path, here: null }
      const stands = here === null ? null : standsAs(here)
      return { kind: 'declared', path, file: FILES[into], changed: answer.changed, stands }
    },
    async clear({ directory, into }) {
      const place = conventionPlaceOf(request, directory)
      if (place.kind === 'outside') return place
      const said = await saidAt(ports, place)
      if (said.kind !== 'read') return said
      const { path } = said
      const asked = clearingOf(said, into)
      const answer = asked === null ? null : await declare(place, asked)
      if (answer !== null && answer.kind !== 'declared') return answer
      if (asked === null || !answer?.changed)
        return { kind: 'nothing', path, files: [SHARED_SETTINGS, LOCAL_SETTINGS] }
      const { convention, act } = asked
      if (act === 'not-here')
        return { kind: 'not-here', path, convention, file: SHARED_SETTINGS, still: null }
      const still = stillSaid(said, asked.into)
      return { kind: 'cleared', path, convention, file: FILES[asked.into], still }
    },
  }
}

/** Where a declaring would land, for the person who is asked whether it may. */
export function describedConventions(
  request: Request,
  ports: Pick<ConventionBindingPorts, 'access' | 'conventions'>,
): DescribedConventions {
  return {
    async target({ directory, into }, act) {
      const place = conventionPlaceOf(request, directory)
      if (place.kind === 'outside') return null
      const { root: workspace } = place
      const said = await saidAt(ports, place)
      if (said.kind !== 'read') return null
      const file = act === 'set' ? (into ?? 'shared') : clearingOf(said, into)?.into
      const at = { workspace, path: said.path }
      return file === undefined ? { ...at, file: null } : { ...at, file: FILES[file], into: file }
    },
  }
}

const conventionsNow = (ctx: Context) => () => ctx.get(workspaceConventionsKey, false) ?? undefined

export function bindReleaseWorkspace(
  ctx: Context,
  parent: CallAccess<unknown> & Readonly<{ request: Request }>,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const line = sessionWorkOf(parent.principal, parent.tenant)?.session
  const ports: ConventionBindingPorts = {
    access: access(parent.principal, parent.tenant),
    conventions: conventionsNow(ctx),
    by: agentAuthor(line === undefined ? `call:${parent.call}` : `session:${line}`),
    name: () => ({
      id: `convention-${randomUUID()}`,
      atMs: /* wall-clock: operation-timing -- names one write, by which it is told from an earlier one */ Date.now(),
    }),
  }
  return attachConventions(scope, boundConventions(parent.request, ports))
}

/** The release card of a declaring says which workspace and which file it is about. */
export function attachReleaseWorkspace(
  ctx: Context,
  input: Readonly<{ principal: unknown; tenant: TenantId; name: string; signal: AbortSignal }>,
): () => void {
  const line = sessionWorkOf(input.principal, input.tenant)?.session
  if (input.name !== 'Workspace' || line === undefined) return () => undefined
  const ports = { access: access(input.principal, input.tenant), conventions: conventionsNow(ctx) }
  return lendConventions(input.signal, {
    async target(asked, act) {
      const at = await stepInstancesOf(ctx)(input.tenant, line as SessionId)
      const request = at?.directory === undefined ? {} : { directory: at.directory }
      return describedConventions(request, ports).target(asked, act)
    },
  })
}
