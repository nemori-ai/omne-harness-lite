import { readDeclared, rootOf, type Root } from '@omne-harness/workspace'
import type { FilesScope } from '@omne-harness/execution-environment-contract'
import { access as asking, tenantCodec, type Access } from '@omne-harness/legal-identity'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import type { PortAnswer } from '@omne-harness/plugin-protocol'
import {
  CONVENTION_BOUNDS,
  declarationOver,
  directoryHolds,
  instanceId,
  pathSegments,
  ROOT_PATH,
  type ConventionName,
  type ConventionOperation,
  type DeclaredConvention,
  type InstanceAt,
  type RelativePath,
  type WorkspaceCatalog,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { join } from 'node:path'
import { nameOfDirectory } from '../session-access/workspace-targets.ts'
import type { PinnedPlace } from '../tool-runtime/holder.ts'
import { askedPlace, type AskedPlace } from './asked-place.ts'
import { heldInstances } from './held-instances.ts'
import { scopeLines, type ScopeLines } from './scope-lines.ts'
import type { PortContents } from './reading-turns.ts'

export type PluginReachPorts = Readonly<{
  catalog(): WorkspaceCatalog<unknown> | undefined
  instances(): Pick<WorkspaceInstances<unknown>, 'verify'> | undefined
  contents: PortContents
  /** What a tool call was pinned to when it was accepted; undefined when it is under way no more. */
  pinned(access: Access<unknown>, call: string): PinnedPlace | undefined
  mayRead(scope: FilesScope, real: string): Promise<boolean>
  /** The plugin whose item is the one interpretation of a convention now, for this tenant; null when no single one is. It throws when that cannot be read. */
  interpreterOf(access: Access<unknown>, convention: ConventionName): string | null
  operationsOf(access: Access<unknown>, plugin: string): readonly ConventionOperation[]
}>

type NoReach = Extract<PortAnswer, { outcome: 'refused' | 'unavailable' }>
/** `partOf`: the directory that is declared, of which the call may read this part and not all. */
export type ReachedDirectory = Readonly<{ path: RelativePath; partOf?: RelativePath }>
/** Where a search goes in, each place a way in to what the ones before it do not come to, and the directories it leaves out. */
export type Searched = Readonly<{
  starts: readonly RelativePath[]
  without: readonly RelativePath[]
}>
export type PluginReach = Readonly<{
  root: Root
  /** What this plugin interprets, by the path from the root of the instance: of a call made for one directory, the one that is declared over it. */
  directories: readonly ReachedDirectory[]
  only: RelativePath | null
  /** The path as the disk has it, when what is declared nearest over that directory is one of these and the call may read it. */
  named(path: RelativePath): Promise<RelativePath | NoReach | null>
  holds(path: RelativePath): Promise<boolean>
  /** Whether a name in a directory that is read may be told of, whatever is declared over it. */
  mayTell(path: RelativePath): Promise<boolean>
  searched(path: RelativePath): Promise<Searched>
}>

export const refused = (reason: string): NoReach => ({ outcome: 'refused', reason })
export const unavailable = (reason: string): NoReach => ({ outcome: 'unavailable', reason })
const NOT_PERMITTED = refused('not-permitted: there is no such instance for you')
const NOT_ATTACHED = refused(
  'not-attached: a tool call reads only in the workspaces its session worked in when it was made; attach that workspace to the session first, then call again',
)

export const isNoReach = <T extends object>(answer: T | NoReach): answer is NoReach =>
  'outcome' in answer

type CannotTell =
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'instance-unavailable'; reason: string }>
const cannotTell = (answer: CannotTell): NoReach =>
  unavailable(
    answer.kind === 'unavailable'
      ? answer.diagnostic
      : `the workspace is not there now: ${answer.reason}`,
  )

type Within = Readonly<{ at: InstanceAt; files: FilesScope }>
const EVERYTHING: FilesScope = Object.freeze({})
const WHICH = 'which-instance: write instance: one of'

const named = (instance: string, directory: string | undefined): string =>
  directory === undefined ? instance : `${instance} (${nameOfDirectory(directory)})`

function pinnedInstance(
  { instances, files }: PinnedPlace,
  written: string | undefined,
): Within | NoReach {
  if (instances.length > 1 && written === undefined)
    return refused(
      `${WHICH} ${instances.map(({ instance, root }) => named(instance, root)).join(', ')}`,
    )
  const one = instances.find(({ instance }) => written === undefined || instance === written)
  const instance = one && instanceId(one.instance)
  return one && instance ? { at: { workspace: one.id, instance }, files } : NOT_ATTACHED
}

async function heldInstance(
  ports: PluginReachPorts,
  access: Access<unknown>,
  written: string | undefined,
): Promise<Within | NoReach> {
  const held = await heldInstances(ports.catalog(), access)
  const untold = unavailable('the workspaces of this tenant cannot be told now')
  if (held === null) return untold
  const at = held.found.find(({ instance }) => instance === written)
  if (at !== undefined) return { at, files: EVERYTHING }
  if (!held.isAll) return untold
  if (written !== undefined) return NOT_PERMITTED
  const all = held.found.map(({ instance, address }) => named(instance, address))
  return refused(
    all.length === 0
      ? 'which-instance: this tenant has no workspace'
      : `${WHICH} ${all.join(', ')}`,
  )
}

const isOfGit = (path: RelativePath): boolean =>
  pathSegments(path).some(segment => segment.toLowerCase() === '.git')

function ofConventions<T>(ask: () => T): Readonly<{ told: T }> | NoReach {
  try {
    return { told: ask() }
  } catch (error) {
    return unavailable(`what interprets a convention cannot be read now: ${String(error)}`)
  }
}

async function instanceFor(
  ports: PluginReachPorts,
  access: Access<unknown>,
  { call }: PortCaller,
  written: string | undefined,
): Promise<Within | NoReach> {
  if (call === undefined) return heldInstance(ports, access, written)
  const pinned = ports.pinned(access, call)
  return pinned === undefined ? NOT_ATTACHED : pinnedInstance(pinned, written)
}

type Said = Readonly<{
  root: Root
  declared: readonly DeclaredConvention[]
  mine: readonly RelativePath[]
}>

async function saidIn(
  ports: PluginReachPorts,
  access: Access<unknown>,
  plugin: string,
  at: InstanceAt,
): Promise<Said | NoReach> {
  const instances = ports.instances()
  if (instances === undefined) return unavailable('the workspaces are not there now')
  const place = await rootOf(instances, access, at)
  if (place.kind === 'not-permitted') return NOT_PERMITTED
  if (place.kind !== 'root') return cannotTell(place)
  const { root } = place
  const said = await readDeclared(ports.contents, root, CONVENTION_BOUNDS.declared)
  if (said.kind === 'unreadable') return unavailable(`${said.file} cannot be read: ${said.reason}`)
  if (said.kind === 'file-refused')
    return unavailable(`${said.file} cannot be read: ${said.refused}`)
  if (said.kind !== 'read') return cannotTell(said)
  const { declared } = said
  const interpreted = ofConventions(() =>
    declared.filter(({ convention }) => ports.interpreterOf(access, convention) === plugin),
  )
  if (isNoReach(interpreted)) return interpreted
  return { root, declared, mine: interpreted.told.map(({ path }) => path) }
}

async function onlyIn(
  { contents }: PluginReachPorts,
  root: Root,
  asked: AskedPlace | null,
): Promise<Readonly<{ only: RelativePath | null }> | NoReach> {
  if (asked === null) return { only: null }
  const named = await contents.spelled({ ...root, path: asked.directory })
  if (named.kind === 'read') return { only: named.value }
  return named.kind === 'unavailable'
    ? unavailable(named.diagnostic)
    : refused(`outside: ${asked.directory} cannot be looked in`)
}

const NO_LINES: ScopeLines = { opens: [], shuts: [] }

const depthOf = (path: RelativePath): number => pathSegments(path).length
const outermost = (paths: readonly RelativePath[]): readonly RelativePath[] =>
  [...new Set(paths)].filter(
    path => !paths.some(other => other !== path && directoryHolds(other, path)),
  )
const deepestOver = (all: readonly RelativePath[], path: RelativePath): number =>
  Math.max(-1, ...all.filter(each => directoryHolds(each, path)).map(depthOf))

/** From a start all is come to that no directory left out stands before: what lies open behind one is a start of its own. */
function startsIn(
  path: RelativePath,
  ways: readonly RelativePath[],
  without: readonly RelativePath[],
): readonly RelativePath[] {
  const starts = [path]
  const below = [...new Set(ways)].filter(way => way !== path && directoryHolds(path, way))
  for (const way of below.sort(
    (one, other) => depthOf(one) - depthOf(other) || (one < other ? -1 : 1),
  ))
    if (deepestOver(without, way) > deepestOver(starts, way)) starts.push(way)
  return starts
}

async function reachOver(
  ports: PluginReachPorts,
  files: FilesScope,
  { root, declared, mine }: Said,
  only: RelativePath | null,
): Promise<PluginReach> {
  const mineOver = (path: RelativePath): RelativePath | null => {
    const over = declarationOver(declared, path)
    return over !== null && mine.includes(over.path) ? over.path : null
  }
  const isUnbound = files.read === undefined && files.except === undefined
  const mayRead = async (path: RelativePath): Promise<boolean> =>
    !isOfGit(path) && (isUnbound || ports.mayRead(files, join(root.root, path)))
  const holds = async (path: RelativePath): Promise<boolean> =>
    directoryHolds(only ?? ROOT_PATH, path) && mineOver(path) !== null && mayRead(path)
  const over = only === null ? null : mineOver(only)
  const lines = isUnbound ? NO_LINES : await scopeLines(root.root, files)
  const opened = async (directory: RelativePath): Promise<readonly ReachedDirectory[]> => {
    if (await mayRead(directory)) return [{ path: directory }]
    const inIt = lines.opens.filter(each => mineOver(each) === directory)
    const isOpen = await Promise.all(inIt.map(mayRead))
    return outermost(inIt.filter((_, at) => isOpen[at])).map(path => ({ path, partOf: directory }))
  }
  return {
    root,
    directories: over === null ? (await Promise.all(mine.map(opened))).flat() : [{ path: over }],
    only,
    holds,
    mayTell: mayRead,
    async searched(path) {
      const shut = await Promise.all(lines.shuts.map(holds))
      const without = [
        ...declared.flatMap(each => (mine.includes(each.path) ? [] : [each.path])),
        ...lines.shuts.filter((_, at) => !shut[at]),
      ]
      const open = await Promise.all([...mine, ...lines.opens].map(holds))
      const ways = [...mine, ...lines.opens].filter((_, at) => open[at])
      return { starts: startsIn(path, ways, without), without }
    },
    async named(path) {
      const name = await ports.contents.spelled({ ...root, path })
      if (name.kind === 'read') return (await holds(name.value)) ? name.value : null
      return name.kind === 'unavailable' ? unavailable(name.diagnostic) : null
    },
  }
}

/** Where the code of a plugin may read files now: in one instance, the directories declared as a convention that this plugin alone interprets, and of these only what the tool call it is made in may read and was made for. */
export async function pluginReach(
  ports: PluginReachPorts,
  caller: PortCaller,
  written: string | undefined,
): Promise<PluginReach | NoReach> {
  const tenant = tenantCodec.parse(caller.tenant)
  if (!tenant.ok) return NOT_PERMITTED
  const access = asking(caller.principal, tenant.value)
  const operations = ofConventions(() =>
    caller.asked === undefined ? [] : ports.operationsOf(access, caller.plugin),
  )
  if (isNoReach(operations)) return operations
  const asked = askedPlace(caller.asked, operations.told)
  if (asked === 'unclear')
    return refused(
      'outside: which directory this call was made for cannot be told by its arguments',
    )
  if (asked?.instance !== undefined && (written ?? asked.instance) !== asked.instance)
    return refused(`outside: this call was made for the instance ${asked.instance}`)
  const within = await instanceFor(ports, access, caller, asked?.instance ?? written)
  if (isNoReach(within)) return within
  const said = await saidIn(ports, access, caller.plugin, within.at)
  if (isNoReach(said)) return said
  const part = await onlyIn(ports, said.root, asked)
  return isNoReach(part) ? part : reachOver(ports, within.files, said, part.only)
}
