import { randomUUID } from 'node:crypto'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { access, type Access } from '@omne-harness/legal-identity'
import { pinnedFiles, pinnedRoots, type FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import {
  CODE_CONVENTION,
  LOCAL_SETTINGS,
  ROOT_PATH,
  SHARED_SETTINGS,
  conventionName,
  instanceId,
  relativePath,
  type ConventionHere,
  type DeclareAnswer,
  type DeclareAsked,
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
  type BoundConventions,
  type ConventionStands,
  type ConventionStop,
} from '@omne-harness/workspace-tools'
import { pinnedRoot } from '../tool-runtime/pinned-root.ts'
import { mayWriteIn } from './workspace-directory.ts'

type Request = Pick<FixedToolRequest, 'directory'>
type Place = Readonly<{
  kind: 'at'
  at: InstanceAt & Readonly<{ path: RelativePath }>
  mayWrite(into: SettingsFile): Promise<boolean>
}>

const FILES = { shared: SHARED_SETTINGS, local: LOCAL_SETTINGS } as const
const unavailable = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const
const closed = (why: string, besides = false) => ({ kind: 'closed', why, besides }) as const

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
  const within = workspaces
    .map(workspace => ({ workspace, below: relative(workspace.root, path) }))
    .filter(({ below }) => !isAbsolute(below) && below.split(sep)[0] !== '..')
    .toSorted((one, other) => other.workspace.root.length - one.workspace.root.length)[0]
  const instance = within && instanceId(within.workspace.instance)
  if (!within || !instance) return outside
  const { id: workspace, root } = within.workspace
  const below = within.below === '' ? ROOT_PATH : relativePath(within.below.split(sep).join('/'))
  if (below === null) return outside
  return {
    kind: 'at',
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

/** `code` is in no list of what is declared, so it is taken out of whichever file has it. */
function clearings(here: ConventionHere | null, into: SettingsFile | undefined): DeclareAsked[] {
  const install = null
  if (here === null)
    return (into === undefined ? (['shared', 'local'] as const) : [into]).map(file => ({
      act: 'withdraw',
      convention: CODE_CONVENTION,
      into: file,
      install,
    }))
  const { convention } = here.standing
  return into === 'local' && here.writtenIn === 'shared'
    ? [{ act: 'not-here', convention, into, install }]
    : [{ act: 'withdraw', convention, into: into ?? here.writtenIn, install }]
}

export type ConventionBindingPorts = Readonly<{
  access: Access<unknown>
  conventions(): Pick<WorkspaceConventions<unknown>, 'read' | 'declare'> | undefined
  name(): WriteName
}>

/** The declaring of a person, asked for by an agent: in the workspaces its call was pinned to, and only where that call may write. */
export function boundConventions(
  request: Request,
  { access: asker, conventions, name }: ConventionBindingPorts,
): BoundConventions {
  const ABSENT = unavailable('what is declared in the workspace cannot be asked about now')

  async function declare({ at, mayWrite }: Place, asked: DeclareAsked) {
    const { into } = asked
    if (!(await mayWrite(into))) return closed(`this session may not write ${FILES[into]} there`)
    const answer = await conventions()?.declare(asker, at, name(), asked)
    if (answer === undefined) return ABSENT
    return answer.kind === 'declared' ? answer : undone(answer, into)
  }

  /** What is written of exactly this directory. That it is code is not told here. */
  async function writtenOf({ at }: Place) {
    const read = await conventions()?.read(asker, at, [])
    if (read === undefined) return ABSENT
    if (read.kind !== 'read') return notReached(read)
    const { declared } = read
    if (declared.kind !== 'read') return notDeclared(declared, 'local')
    const here = declared.directories.find(({ path }) => path === at.path) ?? null
    return { kind: 'read', here } as const
  }

  return {
    async set({ directory, convention: text, into = 'shared' }) {
      const place = conventionPlaceOf(request, directory)
      if (place.kind === 'outside') return place
      const convention = conventionName(text)
      if (convention === null) return { kind: 'not-a-name' }
      const answer = await declare(place, { act: 'follow', convention, into, install: null })
      if (answer.kind !== 'declared') return answer
      const written = await writtenOf(place).catch(() => ABSENT)
      const here = written.kind === 'read' ? written.here : null
      const stands = here === null ? null : standsAs(here)
      const { changed } = answer
      return { kind: 'declared', path: place.at.path, file: FILES[into], changed, stands }
    },
    async clear({ directory, into }) {
      const place = conventionPlaceOf(request, directory)
      if (place.kind === 'outside') return place
      const written = await writtenOf(place)
      if (written.kind !== 'read') return written
      const { path } = place.at
      for (const asked of clearings(written.here, into)) {
        const answer = await declare(place, asked)
        if (answer.kind !== 'declared') return answer
        const { convention, act } = asked
        const isNotHere = act === 'not-here'
        const file = isNotHere ? SHARED_SETTINGS : FILES[asked.into]
        if (answer.changed)
          return { kind: isNotHere ? 'not-here' : 'cleared', path, convention, file }
      }
      return { kind: 'nothing', path, files: [SHARED_SETTINGS, LOCAL_SETTINGS] }
    },
  }
}

export function bindReleaseWorkspace(
  ctx: Context,
  parent: CallAccess<unknown> & Readonly<{ request: Request }>,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const ports: ConventionBindingPorts = {
    access: access(parent.principal, parent.tenant),
    conventions: () => ctx.get(workspaceConventionsKey, false) ?? undefined,
    name: () => ({
      id: `convention-${randomUUID()}`,
      atMs: /* wall-clock: operation-timing -- names one write, by which it is told from an earlier one */ Date.now(),
    }),
  }
  return attachConventions(scope, boundConventions(parent.request, ports))
}
