import type { Context } from '@deepseek-ai/cordis'
import { access as asking, tenantCodec, type Access } from '@omne-harness/legal-identity'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import type { Port, PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import { readDeclared, rootOf, type Root } from '@omne-harness/workspace'
import {
  pathSegments,
  relativePath,
  ROOT_PATH,
  type ConventionOperation,
  type RelativePath,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { conventionsOnPoint } from '@omne-harness/workspace-cordis-contract/cordis'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { heldInstances } from './held-instances.ts'
import { declaredOnDisk, folded, onDisk } from './on-disk.ts'
import { refused, unavailable, type PluginReachPorts } from './plugin-reach.ts'

export type AskedDirectoryPorts = Readonly<{
  operationsOf(access: Access<unknown>, plugin: string): readonly ConventionOperation[]
  rootOf(access: Access<unknown>, instance: string): Promise<Root | null>
  contents: Pick<WorkspaceContents, 'read'>
  interpreterOf: PluginReachPorts['interpreterOf']
}>

type Fields = Readonly<Record<string, PortData>>
type Asked = Readonly<{ instance: string; directory: RelativePath }>

const textIn = (fields: unknown, key: string): string | undefined => {
  const value: unknown =
    typeof fields === 'object' && fields !== null ? Reflect.get(fields, key) : null
  return typeof value === 'string' ? value : undefined
}

/** The instance and the directory a call was made for, when its tool is an operation of a convention and both are filled in. */
function askedOf(
  call: NonNullable<PortCaller['asked']>,
  operations: readonly ConventionOperation[],
): Asked | null {
  const fills = operations.find(
    ({ tool, command }) => tool === call.tool && command === call.command,
  )?.fills
  if (fills === undefined) return null
  const instance = textIn(call.arguments, fills.instance)
  const directory = relativePath(textIn(call.arguments, fills.directory))
  return instance === undefined || directory === null ? null : { instance, directory }
}

const lead = (path: RelativePath, count: number): RelativePath =>
  pathSegments(path).slice(0, count).join('/') as RelativePath

/** Whether a path is in a directory, both below the root of one instance: by the disk where the spelling alone cannot tell. */
async function isIn(
  directory: RelativePath,
  path: RelativePath,
  root: () => Promise<Root | null>,
): Promise<boolean> {
  if (directory === ROOT_PATH || `${path}/`.startsWith(`${directory}/`)) return true
  const same = lead(path, pathSegments(directory).length)
  if (path === ROOT_PATH || folded(same) !== folded(directory)) return false
  const at = await root()
  if (at === null) return false
  const [one, other] = await Promise.all([onDisk(at.root, same), onDisk(at.root, directory)])
  return one !== null && one === other
}

const OUTSIDE = 'outside'

type Bounds = Readonly<{
  asked: Asked
  root: () => Promise<Root | null>
  /** The directory that is declared, which the one asked for is or is a part of; null when that cannot be told. */
  declared: () => Promise<RelativePath | null>
}>

/** The port as it reads for one call: below the directory the call was made for and nowhere else. It gives nothing the port itself does not. */
function bounded(port: Port, { asked: { instance, directory }, root, declared }: Bounds) {
  const holds = async (written: string) => {
    const path = relativePath(written)
    return path !== null && (await isIn(directory, path, root))
  }
  const outside = (path: string): PortAnswer =>
    refused(`${OUTSIDE}: ${path} is not in ${directory}, which this call was made for`)

  async function below(method: 'list' | 'find', fields: Fields): Promise<PortAnswer> {
    const path = textIn(fields, 'path')
    if (path !== undefined && !(await holds(path))) return outside(path)
    const answer = await port[method]!(fields)
    if (method === 'find' || path !== undefined || answer.outcome !== 'done') return answer
    const over = await declared()
    if (over === null) return answer
    const entries = [{ name: over, kind: 'directory' }]
    return { outcome: 'done', value: { entries, skipped: [], next: null } }
  }

  async function read(fields: Fields): Promise<PortAnswer> {
    const paths = fields['paths'] as readonly string[]
    const isHere = await Promise.all(paths.map(holds))
    const here = paths.filter((_, at) => isHere[at])
    if (here.length === paths.length) return port['read']!(fields)
    const nothing: PortAnswer = { outcome: 'done', value: { files: [], rest: [] } }
    const answer = here.length === 0 ? nothing : await port['read']!({ ...fields, paths: here })
    if (answer.outcome !== 'done') return answer
    const { files, rest } = answer.value as {
      files: readonly { path: string }[]
      rest: readonly string[]
    }
    const given = files.values()
    const inOrder = paths.flatMap((path, at) => {
      if (!isHere[at]) return [{ path, kind: 'refused', reason: OUTSIDE }]
      const next = given.next()
      return next.done === true ? [] : [next.value]
    })
    return { outcome: 'done', value: { files: inOrder, rest: [...rest] } as PortData }
  }

  const inInstance = (run: (fields: Fields) => Promise<PortAnswer>) => async (input: PortData) => {
    const fields = (input ?? {}) as Fields
    const written = textIn(fields, 'instance')
    return written !== undefined && written !== instance
      ? refused(`${OUTSIDE}: this call was made for the instance ${instance}`)
      : run({ ...fields, instance })
  }
  return {
    list: inInstance(fields => below('list', fields)),
    find: inInstance(fields => below('find', fields)),
    read: inInstance(read),
  }
}

type Asking = Pick<Bounds, 'asked' | 'root'> &
  Readonly<{ access: Access<unknown>; caller: PortCaller }>

async function declaredOver(
  { contents, interpreterOf }: AskedDirectoryPorts,
  { access, caller, asked: { directory }, root }: Asking,
): Promise<RelativePath | null> {
  const at = await root()
  const said = at === null ? null : await readDeclared(contents, at)
  if (at === null || said?.kind !== 'read') return null
  const over = await declaredOnDisk(at.root, said.declared, directory)
  return over !== null && interpreterOf(access, over.convention) === caller.plugin
    ? over.path
    : null
}

export const withinAsked =
  (make: PortFactory<PortCaller>, ports: AskedDirectoryPorts): PortFactory<PortCaller> =>
  caller => {
    const port = make(caller)
    const tenant = tenantCodec.parse(caller.tenant)
    if (caller.asked === undefined || !tenant.ok) return port
    const access = asking(caller.principal, tenant.value)
    let asked: Asked | null
    try {
      asked = askedOf(caller.asked, ports.operationsOf(access, caller.plugin))
    } catch (error) {
      const why = unavailable(`what this call was made for cannot be told: ${String(error)}`)
      return Object.fromEntries(Object.keys(port).map(name => [name, async () => why]))
    }
    if (asked === null) return port
    const { instance } = asked
    let known: Promise<Root | null> | undefined
    const root = () => (known ??= ports.rootOf(access, instance))
    const declared = () => declaredOver(ports, { access, caller, asked, root })
    return bounded(port, { asked, root, declared })
  }

export const askedDirectoryPorts = (
  ctx: Context,
  { interpreterOf, catalog, instances, contents }: PluginReachPorts,
): AskedDirectoryPorts => ({
  contents,
  interpreterOf,
  operationsOf(access, plugin) {
    const all = conventionsOnPoint(ctx).all(tenantScope(access.tenant))
    if (all === null) throw new Error('the conventions cannot be read now')
    return [...all].flatMap(([convention, { operations = [] }]) =>
      operations.length > 0 && interpreterOf(access, convention) === plugin ? operations : [],
    )
  },
  async rootOf(access, instance) {
    const held = await heldInstances(catalog(), access)
    const at = held?.found.find(each => each.instance === instance)
    const verifying = instances()
    if (at === undefined || verifying === undefined) return null
    const place = await rootOf(verifying, access, at)
    return place.kind === 'root' ? place.root : null
  },
})
