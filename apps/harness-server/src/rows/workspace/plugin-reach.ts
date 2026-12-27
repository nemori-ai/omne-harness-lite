import { readDeclared, rootOf, type Root } from '@omne-harness/workspace'
import { access as asking, tenantCodec, type Access } from '@omne-harness/legal-identity'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import type { PortAnswer } from '@omne-harness/plugin-protocol'
import type { PinnedInstance } from '@omne-harness/tool-contract'
import {
  declarationOver,
  instanceId,
  type ConventionName,
  type InstanceAt,
  type RelativePath,
  type WorkspaceCatalog,
  type WorkspaceContents,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { heldInstances } from './held-instances.ts'
import { nameOfDirectory } from '../session-access/workspace-targets.ts'

export type PluginReachPorts = Readonly<{
  catalog(): WorkspaceCatalog<unknown> | undefined
  instances(): Pick<WorkspaceInstances<unknown>, 'verify'> | undefined
  contents: Pick<WorkspaceContents, 'list' | 'read' | 'find'>
  /** The instances a tool call was pinned to when it was accepted; undefined when it was to none. */
  pinned(access: Access<unknown>, call: string): readonly PinnedInstance[] | undefined
  /** The plugin whose item is the one interpretation of a convention now, for this tenant; null when no single one is. It throws when that cannot be read. */
  interpreterOf(access: Access<unknown>, convention: ConventionName): string | null
}>

type NoReach = Extract<PortAnswer, { outcome: 'refused' | 'unavailable' }>
export type PluginReach = Readonly<{
  root: Root
  /** What this plugin interprets, by the path from the root of the instance. */
  directories: readonly RelativePath[]
  /** Whether what is declared nearest over a path is one of these. */
  holds(path: RelativePath): boolean
}>

export const refused = (reason: string): NoReach => ({ outcome: 'refused', reason })
export const unavailable = (reason: string): NoReach => ({ outcome: 'unavailable', reason })
const NOT_PERMITTED = refused('not-permitted: there is no such instance for you')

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

async function instanceFor(
  ports: PluginReachPorts,
  access: Access<unknown>,
  call: string | undefined,
  written: string | undefined,
): Promise<InstanceAt | NoReach> {
  if (written === undefined) {
    const pinned = call === undefined ? undefined : ports.pinned(access, call)
    const [only, ...others] = pinned ?? []
    const instance = only === undefined ? null : instanceId(only.instance)
    if (only !== undefined && instance !== null && others.length === 0)
      return { workspace: only.id, instance }
  }
  const held = await heldInstances(ports.catalog(), access)
  if (held === null) return unavailable('the workspaces of this tenant cannot be told now')
  if (written !== undefined) {
    const found = held.find(({ instance }) => instance === written)
    return found ?? NOT_PERMITTED
  }
  const named = held.map(({ instance, address }) => `${instance} (${nameOfDirectory(address)})`)
  return refused(
    named.length === 0
      ? 'which-instance: this tenant has no workspace'
      : `which-instance: this is not called in exactly one workspace, so write instance: one of ${named.join(', ')}`,
  )
}

/** Where the code of a plugin may read files now: in one instance, the directories declared as a convention that this plugin alone interprets. */
export async function pluginReach(
  ports: PluginReachPorts,
  caller: PortCaller,
  written: string | undefined,
): Promise<PluginReach | NoReach> {
  const tenant = tenantCodec.parse(caller.tenant)
  if (!tenant.ok) return NOT_PERMITTED
  const access = asking(caller.principal, tenant.value)
  const at = await instanceFor(ports, access, caller.call, written)
  if (isNoReach(at)) return at
  const instances = ports.instances()
  if (instances === undefined) return unavailable('the workspaces are not there now')
  // Verified once for each time the port is asked: what is read then is read below that very directory.
  const place = await rootOf(instances, access, at)
  if (place.kind === 'not-permitted') return NOT_PERMITTED
  if (place.kind !== 'root') return cannotTell(place)
  const { root } = place
  const said = await readDeclared(ports.contents, root)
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
  return {
    root,
    directories: mine,
    holds(path) {
      const over = declarationOver(said.declared, path)
      return over !== null && mine.includes(over.path)
    },
  }
}
