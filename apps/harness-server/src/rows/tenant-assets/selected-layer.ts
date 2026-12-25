import {
  collectCandidates,
  MAX_ASSET_PAGE,
  type AssetEntry,
  type AssetLayerSource,
  type AssetListRequest,
  type BodyContract,
  type Candidate,
  type CapabilityId,
  type JsonValue,
  type LayerInput,
  type PackageReader,
} from '@omne-harness/assets'
import type { Access } from '@omne-harness/legal-identity'
import {
  workspaceBody,
  workspaceLayerSource,
  workspaceMemberOf,
  workspaceReader,
  type WorkspaceLayerInput,
} from '@omne-harness/workspace-asset-source'
import type { WorkspaceSources } from '@omne-harness/workspace-contract'
import { memberKey, type SelectedMember, type SelectedTurn } from './selected-turns.ts'

const LAYER = 'workspace' as const

type Locator = Readonly<{ ref: string; digest: string }>

type Layers = Readonly<{
  sources: readonly AssetLayerSource[]
  body(candidate: Candidate): Promise<JsonValue | undefined>
  readerOf(locator: Locator): PackageReader
}>

/** What a turn's selected resource is read as: the one workspace it adopted, or what its DRB gave. */
export type Chosen = 'workspace' | SelectedTurn

export type SelectedLayerInput = Readonly<{
  sources: Pick<WorkspaceSources<unknown>, 'adopted' | 'open'>
  access: Access<unknown>
  key: string
  contractOf(category: string): BodyContract | undefined
  /** The layers under this one: an asset member's candidates are found there, as they are held. */
  held: Layers
  chosen(): Promise<Chosen>
}>

type Adopted = Extract<SelectedTurn, { state: 'adopted' }>
type WorkspaceMember = Extract<SelectedMember, { kind: 'workspace' }>
type Part =
  | Readonly<{ state: 'read'; candidates: readonly Candidate[]; lacking?: true }>
  | LayerInput

const UNAVAILABLE = Object.freeze({ layer: LAYER, state: 'unavailable' } as const)
const NOT_APPLICABLE = Object.freeze({ layer: LAYER, state: 'not-applicable' } as const)
const NOTHING = Object.freeze({ state: 'read', candidates: Object.freeze([]) } as const)

function memberInput(
  input: SelectedLayerInput,
  member: WorkspaceMember,
): WorkspaceLayerInput<unknown> {
  const { sources, access, contractOf } = input
  return { sources, access, contractOf, key: memberKey(input.key, member.key), member: member.key }
}

/** A tenant no longer let into a workspace reads nothing from it, nor from one whose sources could not be read when the turn adopted. */
async function standingOf(
  input: WorkspaceLayerInput<unknown>,
): Promise<'shut' | 'missing' | 'there'> {
  try {
    const adopted = await input.sources.adopted(input.access, { key: input.key })
    if (adopted.kind === 'not-permitted') return 'shut'
    return adopted.kind === 'none' ? 'missing' : 'there'
  } catch {
    return 'there'
  }
}

async function workspacePart(
  input: SelectedLayerInput,
  member: WorkspaceMember,
  capability: CapabilityId,
): Promise<Part> {
  const at = memberInput(input, member)
  const standing = await standingOf(at)
  if (standing === 'shut') return NOTHING
  if (standing === 'missing') return { ...NOTHING, lacking: true }
  return workspaceLayerSource(at).candidates(capability)
}

/** An asset member gives its candidates as the most specific layer holding it has them, flags and all. */
async function assetPart(held: Layers, asset: string, capability: CapabilityId): Promise<Part> {
  const layers = await collectCandidates(held.sources, capability)
  if (layers.some(layer => layer.state === 'unavailable')) return UNAVAILABLE
  const holding = layers
    .map(layer => (layer.state === 'read' ? layer.candidates : []))
    .map(candidates => candidates.filter(candidate => candidate.asset === asset))
    .findLast(candidates => candidates.length > 0)
  return { state: 'read', candidates: holding ?? [] }
}

async function candidatesOf(
  input: SelectedLayerInput,
  turn: Adopted,
  capability: CapabilityId,
): Promise<LayerInput> {
  const parts = await Promise.all(
    turn.members.map(member =>
      member.kind === 'asset'
        ? assetPart(input.held, member.asset, capability)
        : workspacePart(input, member, capability),
    ),
  )
  if (parts.some(part => part.state === 'unavailable')) return UNAVAILABLE
  const read = parts.flatMap(part => (part.state === 'read' ? [part.candidates] : []))
  const lacking = turn.lacking || parts.some(part => part.state === 'read' && part.lacking)
  if (read.length === 0 && !lacking) return NOT_APPLICABLE
  const layer = { layer: LAYER, state: 'read', candidates: read.flat() } as const
  return lacking ? { ...layer, lacking } : layer
}

type Gathered = { items: AssetEntry[]; partial: boolean; applicable: boolean }

async function gatherMember(
  input: SelectedLayerInput,
  member: WorkspaceMember,
  category: string,
  gathered: Gathered,
): Promise<'unavailable' | 'invalid' | undefined> {
  const at = memberInput(input, member)
  const standing = await standingOf(at)
  if (standing !== 'there') {
    gathered.applicable = true
    gathered.partial ||= standing === 'missing'
    return undefined
  }
  const source = workspaceLayerSource(at)
  let after: string | null = null
  do {
    const page = await source.list({ category, after, limit: MAX_ASSET_PAGE })
    if (page.state === 'invalid' || page.state === 'unavailable') return page.state
    if (page.state === 'not-applicable') return undefined
    gathered.applicable = true
    gathered.items.push(...page.page.items)
    gathered.partial ||= page.page.completeness === 'partial'
    after = page.page.next
  } while (after !== null)
  return undefined
}

async function listOf(input: SelectedLayerInput, turn: Adopted, request: AssetListRequest) {
  const gathered: Gathered = {
    items: [],
    partial: turn.lacking,
    applicable: turn.lacking || turn.members.some(member => member.kind === 'asset'),
  }
  for (const member of turn.members) {
    if (member.kind !== 'workspace') continue
    const stop = await gatherMember(input, member, request.category, gathered)
    if (stop === 'invalid') return { state: 'invalid' } as const
    if (stop === 'unavailable') return UNAVAILABLE
  }
  if (!gathered.applicable) return NOT_APPLICABLE
  const start =
    request.after === null ? 0 : gathered.items.findIndex(item => item.asset === request.after) + 1
  if (start === 0 && request.after !== null) return { state: 'invalid' } as const
  const items = gathered.items.slice(start, start + request.limit)
  const more = start + request.limit < gathered.items.length
  const completeness = gathered.partial ? 'partial' : 'complete'
  const page = { items, next: more ? (items.at(-1)?.asset ?? null) : null, completeness } as const
  return { layer: LAYER, state: 'read', page } as const
}

const unreadOf = (turn: Exclude<SelectedTurn, Adopted>) =>
  turn.state === 'unreadable' ? UNAVAILABLE : NOT_APPLICABLE

/** The workspace input of the member a ref names; null for the turn's one workspace, undefined for none. */
async function placeOf(
  input: SelectedLayerInput,
  ref: string,
): Promise<WorkspaceLayerInput<unknown> | null | undefined> {
  const named = workspaceMemberOf(ref)
  if (named === undefined) return undefined
  const chosen = await input.chosen()
  if (named === null) return chosen === 'workspace' ? null : undefined
  if (chosen === 'workspace' || chosen.state !== 'adopted') return undefined
  const member = chosen.members.find(each => each.kind === 'workspace' && each.key === named)
  return member?.kind === 'workspace' ? memberInput(input, member) : undefined
}

const NO_PACKAGE: PackageReader = {
  manifest: async () => ({ failure: 'package-not-found' }),
  open: async () => ({ failure: 'package-not-found' }),
}

/** The selected-resource layer of a turn: one workspace, or the sources a DRB gave, in their order. */
export function selectedLayer(input: SelectedLayerInput): Layers {
  const plain: WorkspaceLayerInput<unknown> = input
  const one = workspaceLayerSource(plain)
  const source: AssetLayerSource = {
    layer: LAYER,
    async candidates(capability) {
      const chosen = await input.chosen()
      if (chosen === 'workspace') return one.candidates(capability)
      if (chosen.state !== 'adopted') return unreadOf(chosen)
      return candidatesOf(input, chosen, capability)
    },
    async list(request) {
      if (request.limit < 1 || request.limit > MAX_ASSET_PAGE) return { state: 'invalid' }
      const chosen = await input.chosen()
      if (chosen === 'workspace') return one.list(request)
      if (chosen.state !== 'adopted') return unreadOf(chosen)
      return listOf(input, chosen, request)
    },
  }
  const readerAt = async (locator: Locator): Promise<PackageReader> => {
    const place = await placeOf(input, locator.ref)
    if (place === undefined)
      return workspaceMemberOf(locator.ref) === undefined
        ? input.held.readerOf(locator)
        : NO_PACKAGE
    return workspaceReader(place ?? plain)({ assetRef: locator.ref, version: locator.digest })
  }
  return {
    sources: [source],
    async body(candidate) {
      const place = await placeOf(input, candidate.asset)
      if (place !== undefined) return workspaceBody(place ?? plain)(candidate)
      return workspaceMemberOf(candidate.asset) === undefined
        ? input.held.body(candidate)
        : undefined
    },
    readerOf: locator => ({
      manifest: async () => (await readerAt(locator)).manifest(),
      open: async (path, expected) => (await readerAt(locator)).open(path, expected),
    }),
  }
}
