import type { Context } from '@deepseek-ai/cordis'
import type { Json, LayerSource } from '@omne-harness/drb-contract'
import { workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import type { InstanceId } from '@omne-harness/workspace-contract'

/** One source of the selected-resource layer, in the order the DRB gave it. */
export type SelectedMember =
  | Readonly<{ kind: 'workspace'; key: string; workspace: WorkspaceId; instance: InstanceId }>
  | Readonly<{ kind: 'asset'; key: string; asset: string }>

/** What one turn of a session that selected a DRB adopted as its selected-resource layer. */
export type SelectedTurn =
  | Readonly<{
      state: 'adopted'
      drb: string
      revision: number
      members: readonly SelectedMember[]
    }>
  | Readonly<{ state: 'not-applicable' | 'unreadable'; reason: string }>

export type SelectedTurns = Readonly<{
  remember(tenant: string, key: string, turn: SelectedTurn): void
  recall(tenant: string, key: string): SelectedTurn | undefined
}>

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

const KEPT = 1024

/** The turns of this process, the latest ones kept; a turn not kept reads as not known. */
export function createSelectedTurns(kept = KEPT): SelectedTurns {
  const turns = new Map<string, SelectedTurn>()
  const at = (tenant: string, key: string) => `${tenant}\n${key}`
  return {
    remember(tenant, key, turn) {
      const place = at(tenant, key)
      turns.delete(place)
      turns.set(place, turn)
      for (const oldest of turns.keys()) {
        if (turns.size <= kept) break
        turns.delete(oldest)
      }
    },
    recall: (tenant, key) => turns.get(at(tenant, key)),
  }
}

const books = new WeakMap<object, SelectedTurns>()

export function selectedTurnsOf(ctx: Context): SelectedTurns {
  const found = books.get(ctx.root)
  if (found !== undefined) return found
  const made = createSelectedTurns()
  books.set(ctx.root, made)
  return made
}
