import type { Json, LayerSource } from '@omne-harness/drb-contract'
import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import type { CategoryView } from '@omne-harness/assets'
import type { Access } from '@omne-harness/legal-identity'
import { layoutsOf } from '@omne-harness/workspace-asset-source'
import type { InstanceId, SourceLayout, WorkspaceSources } from '@omne-harness/workspace-contract'
import { tenantText } from '../../entry/tenant-scope.ts'

/** One source of the selected-resource layer, in the order the DRB gave it. */
export type SelectedMember =
  | Readonly<{
      kind: 'workspace'
      key: string
      workspace: WorkspaceId
      instance: InstanceId
      /** The key its one reading of the run is under, when that is not its own: it stood alone when the run began. */
      read?: string
    }>
  | Readonly<{ kind: 'asset'; key: string; asset: string }>

/** What one turn of a session that selected a DRB adopted as its selected-resource layer. */
export type SelectedTurn =
  | Readonly<{
      state: 'adopted'
      revision: number
      members: readonly SelectedMember[]
      lacking: boolean
    }>
  | Readonly<{ state: 'not-applicable' | 'unreadable'; reason: string }>

/** The key a workspace source is adopted under: the run, and which source it is. What is selected beside it has no part in it, so one run reads a workspace once. */
export const memberKey = (run: string, member: string): string => `${run}\n${member}`

/** The key under which a DRB records what it gave: the run, and how often the selection of the session had changed. */
export const selectionKey = (run: string, revision: string): string => `${run}\n@${revision}`

export const readKey = (
  run: string,
  { key, read }: Extract<SelectedMember, { kind: 'workspace' }>,
) => read ?? memberKey(run, key)

/** A workspace that is selected alone, as a DRB would give it. */
export const memberFor = (workspace: string, instance: string): string =>
  `workspace:${workspace}:${instance}`

type Fields = Readonly<Record<string, Json>>

const fieldsOf = (source: Json): Fields | undefined =>
  typeof source === 'object' && source !== null && !Array.isArray(source)
    ? (source as Fields)
    : undefined

function memberOf({ key, source }: LayerSource): SelectedMember | undefined {
  const fields = fieldsOf(source)
  if (fields?.kind === 'asset' && typeof fields.asset === 'string')
    return { kind: 'asset', key, asset: fields.asset }
  if (fields?.kind !== 'workspace') return undefined
  const { instance } = fields
  if (typeof instance !== 'string' || typeof fields.workspace !== 'string') return undefined
  const workspace = workspaceCodec.parse(fields.workspace)
  if (!workspace.ok) return undefined
  return { kind: 'workspace', key, workspace: workspace.value, instance: instance as InstanceId }
}

/** The sources as members, in their order; a string says which one is not known. */
export function membersOf(layer: readonly LayerSource[]): readonly SelectedMember[] | string {
  const members: SelectedMember[] = []
  for (const each of layer) {
    const member = memberOf(each)
    if (member === undefined) return `the source ${each.key} is of no kind this layer knows`
    members.push(member)
  }
  return members
}

/** Where the workspaces a DRB gave are adopted from, looked up at each call. */
export type MemberPorts = Readonly<{
  sources(): WorkspaceSources<unknown> | undefined
  categories(): CategoryView | undefined
}>

export function layoutsNow(ports: MemberPorts, asker: string): readonly SourceLayout[] | undefined {
  const categories = ports.categories()
  if (categories === undefined) return undefined
  const contracts = categories
    .list(asker)
    .flatMap(item => categories.lookup(item.category, asker) ?? [])
  return layoutsOf(contracts)
}

/** Why no member could be adopted, or the ones whose sources could not be read: those are left out of the turn. */
export type MembersAdopted =
  | Readonly<{ kind: 'failed'; reason: string }>
  | Readonly<{ kind: 'adopted'; lacking: readonly string[] }>

export async function adoptMembers(
  ports: MemberPorts,
  access: Access<unknown>,
  members: readonly SelectedMember[],
  key: string,
): Promise<MembersAdopted> {
  const workspaces = members.filter(member => member.kind === 'workspace')
  const lacking: string[] = []
  if (workspaces.length === 0) return { kind: 'adopted', lacking }
  const sources = ports.sources()
  const layouts = layoutsNow(ports, tenantText(access.tenant))
  if (sources === undefined || layouts === undefined)
    return { kind: 'failed', reason: 'the workspace sources are absent' }
  for (const member of workspaces) {
    const { workspace, instance } = member
    const input = { workspace, instance, key: readKey(key, member), layouts }
    const adopted = await sources.adopt(access, input)
    if (adopted.kind === 'unavailable') lacking.push(member.key)
  }
  return { kind: 'adopted', lacking }
}
