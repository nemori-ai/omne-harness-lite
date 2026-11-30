import type { Json, LayerSource } from '@omne-harness/drb-contract'
import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import type { CategoryView } from '@omne-harness/assets'
import type { Access } from '@omne-harness/legal-identity'
import { layoutsOf } from '@omne-harness/workspace-asset-source'
import type { InstanceId, SourceLayout, WorkspaceSources } from '@omne-harness/workspace-contract'
import { tenantText } from '../../entry/tenant-scope.ts'

/** One source of the selected-resource layer, in the order the DRB gave it. */
export type SelectedMember =
  | Readonly<{ kind: 'workspace'; key: string; workspace: WorkspaceId; instance: InstanceId }>
  | Readonly<{ kind: 'asset'; key: string; asset: string }>

/** What one turn of a session that selected a DRB adopted as its selected-resource layer. */
export type SelectedTurn =
  | Readonly<{
      state: 'adopted'
      revision: number
      members: readonly SelectedMember[]
    }>
  | Readonly<{ state: 'not-applicable' | 'unreadable'; reason: string }>

/** The key a workspace source of a turn is adopted under: the turn's, and which source it is. */
export const memberKey = (turn: string, member: string): string => `${turn}\n${member}`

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

/** Adopts each workspace member under its own key of the turn; the reason when one cannot be read. */
export async function adoptMembers(
  ports: MemberPorts,
  access: Access<unknown>,
  members: readonly SelectedMember[],
  key: string,
): Promise<string | null> {
  const workspaces = members.flatMap(member => (member.kind === 'workspace' ? [member] : []))
  if (workspaces.length === 0) return null
  const sources = ports.sources()
  const layouts = layoutsNow(ports, tenantText(access.tenant))
  if (sources === undefined || layouts === undefined) return 'the workspace sources are absent'
  for (const { workspace, instance, key: source } of workspaces) {
    const input = { workspace, instance, key: memberKey(key, source), layouts }
    const adopted = await sources.adopt(access, input)
    if (adopted.kind === 'unavailable')
      return `the workspace sources of ${source} answered unavailable`
  }
  return null
}
