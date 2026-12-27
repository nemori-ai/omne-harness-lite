import { readDeclared, rootOf, type Root } from '@omne-harness/workspace'
import type { FilesScope } from '@omne-harness/execution-environment-contract'
import { access as asking, tenantCodec, type Access } from '@omne-harness/legal-identity'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import type { PortAnswer } from '@omne-harness/plugin-protocol'
import {
  declarationOver,
  instanceId,
  pathSegments,
  type ConventionName,
  type InstanceAt,
  type RelativePath,
  type WorkspaceCatalog,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { join } from 'node:path'
import { nameOfDirectory } from '../session-access/workspace-targets.ts'
import type { PinnedPlace } from '../tool-runtime/holder.ts'
import { heldInstances } from './held-instances.ts'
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
}>

type NoReach = Extract<PortAnswer, { outcome: 'refused' | 'unavailable' }>
export type PluginReach = Readonly<{
  root: Root
  /** What this plugin interprets, by the path from the root of the instance. */
  directories: readonly RelativePath[]
  /** The path as the disk has it, when what is declared nearest over that directory is one of these and the call may read it. */
  named(path: RelativePath): Promise<RelativePath | NoReach | null>
  holds(path: RelativePath): Promise<boolean>
  /** Whether a name in a directory that is read may be told of, whatever is declared over it. */
  mayTell(path: RelativePath): Promise<boolean>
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

/** Where the code of a plugin may read files now: in one instance, the directories declared as a convention that this plugin alone interprets, and of these only what the tool call it is made in may read. */
export async function pluginReach(
  ports: PluginReachPorts,
  caller: PortCaller,
  written: string | undefined,
): Promise<PluginReach | NoReach> {
  const tenant = tenantCodec.parse(caller.tenant)
  if (!tenant.ok) return NOT_PERMITTED
  const { contents } = ports
  const access = asking(caller.principal, tenant.value)
  const pinned = caller.call === undefined ? undefined : ports.pinned(access, caller.call)
  const within =
    caller.call === undefined
      ? await heldInstance(ports, access, written)
      : pinned === undefined
        ? NOT_ATTACHED
        : pinnedInstance(pinned, written)
  if (isNoReach(within)) return within
  const instances = ports.instances()
  if (instances === undefined) return unavailable('the workspaces are not there now')
  const place = await rootOf(instances, access, within.at)
  if (place.kind === 'not-permitted') return NOT_PERMITTED
  if (place.kind !== 'root') return cannotTell(place)
  const { root } = place
  const said = await readDeclared(contents, root)
  if (said.kind === 'unreadable') return unavailable(`${said.file} cannot be read: ${said.reason}`)
  if (said.kind === 'file-refused')
    return unavailable(`${said.file} cannot be read: ${said.refused}`)
  if (said.kind !== 'read') return cannotTell(said)
  let mine: readonly RelativePath[]
  try {
    mine = said.declared
      .filter(({ convention }) => ports.interpreterOf(access, convention) === caller.plugin)
      .map(({ path }) => path)
  } catch (error) {
    return unavailable(`what interprets a convention cannot be read now: ${String(error)}`)
  }
  const mayRead = async (path: RelativePath): Promise<boolean> =>
    !isOfGit(path) &&
    (within.files.read === undefined && within.files.except === undefined
      ? true
      : ports.mayRead(within.files, join(root.root, path)))
  const holds = async (path: RelativePath): Promise<boolean> => {
    const over = declarationOver(said.declared, path)
    return over !== null && mine.includes(over.path) && mayRead(path)
  }
  const readable = await Promise.all(mine.map(mayRead))
  return {
    root,
    directories: mine.filter((_, at) => readable[at]),
    holds,
    mayTell: mayRead,
    async named(path) {
      const name = await contents.spelled({ ...root, path })
      if (name.kind === 'read') return (await holds(name.value)) ? name.value : null
      return name.kind === 'unavailable' ? unavailable(name.diagnostic) : null
    },
  }
}
