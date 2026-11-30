import {
  packageBody,
  packageDigest,
  packageValue,
  withinDirectory,
  type AssetLayerSource,
  type BodyContract,
  type CategoryAsker,
  type Candidate,
  type OfficialAsset,
  type OfficialAssets,
  type PackageReader,
} from '@omne-harness/assets'
import type { AssetsLocal } from '@omne-harness/assets-local'
import type { JsonValue } from '@omne-harness/json-text'
import type { Access } from '@omne-harness/legal-identity'
import type { DrbServices, TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import type { WorkspaceSources } from '@omne-harness/workspace-contract'
import { tenantText } from '../../entry/tenant-scope.ts'
import { selectedLayer, type Chosen } from './selected-layer.ts'
import { membersOf, type SelectedTurn } from './selected-turns.ts'

/** Where a turn's selected-resource layer comes from, looked up at each call. */
export type WorkspaceLayerPorts = Readonly<{
  sources(): WorkspaceSources<unknown> | undefined
  contractOf(category: string, asker: CategoryAsker): BodyContract | undefined
  drb(): Pick<DrbServices, 'selection'> | undefined
}>

type Locator = Readonly<{ ref: string; digest: string }>

export type AssetLayers = Readonly<{
  sources: readonly AssetLayerSource[]
  body(candidate: Candidate): Promise<JsonValue | undefined>
  readerOf(locator: Locator): PackageReader
}>

export type Within = Readonly<{ version: string; within: string }>

export type TenantAssetLayers = AssetLayers &
  Readonly<{ withinOf(ref: string, digest: string): Within | undefined }>

const ABSENT = Object.freeze({
  kind: 'unavailable',
  diagnostic: 'workspace sources absent',
} as const)
const ABSENT_SOURCES: Pick<WorkspaceSources<unknown>, 'adopted' | 'open'> = {
  adopted: async () => ABSENT,
  open: async () => ABSENT,
}

export function turnKeyOf(scope: unknown): string | null {
  const key = (scope as { key?: unknown } | null)?.key
  return typeof key === 'string' ? key : null
}

export const selectsDrb = (scope: unknown): boolean =>
  (scope as { drb?: unknown } | null)?.drb === true

export const inWorkspace = (ref: string): boolean => ref.startsWith('workspace/')

const WITHIN = '#'

/** Where an exact held version lies, as one text: the asset, and the directory within it. */
export function revisionOf({ asset, within }: Pick<Candidate, 'asset' | 'within'>): string {
  return within === undefined ? asset : `${asset}${WITHIN}${within}`
}

export function candidateOfRevision(revision: string, version: string): Candidate {
  const at = inWorkspace(revision) ? -1 : revision.indexOf(WITHIN)
  const place =
    at < 0 ? { asset: revision } : { asset: revision.slice(0, at), within: revision.slice(at + 1) }
  return { ...place, version, disabled: false, immutable: false, replaceLocked: false }
}

type Judged = Readonly<{ body: JsonValue; digest: string }>

/** The body of a package and the digest of its files; undefined when it cannot be read or judged. */
export async function packageJudged(
  contract: BodyContract | undefined,
  from: PackageReader,
): Promise<Judged | undefined> {
  const layout = contract?.layout
  if (layout === undefined) return undefined
  const listed = await from.manifest()
  if (!('ok' in listed)) return undefined
  const inspected = await layout.inspect(from)
  if (!('ok' in inspected)) return undefined
  const body = packageBody(inspected.ok, listed.ok)
  return 'ok' in body ? { body: body.ok, digest: packageDigest(listed.ok.entries) } : undefined
}

function officialAt(official: OfficialAssets, asset: string, version: string) {
  try {
    const all = official()
    if (all === 'unavailable') return undefined
    return all.find(each => each.asset === asset && each.version === version)
  } catch {
    return undefined
  }
}

const filesOf = (found: OfficialAsset | undefined): PackageReader | undefined => found?.files

/** The official and the tenant layer of one tenant; `contract` is of the category being read; an official asset gives its body and files as the one who brought it gave them. */
export function tenantLayers(
  assets: AssetsLocal,
  sources: readonly AssetLayerSource[],
  contract: () => BodyContract | undefined,
  official: OfficialAssets,
): TenantAssetLayers {
  const places = new Map<string, Within>()
  const judged = new Map<string, Judged>()
  const values = new Map<string, JsonValue>()
  const whole = (assetRef: string, version: string) => assets.packages.reader({ assetRef, version })
  return {
    sources,
    async body(candidate) {
      const { asset, version, within, valueAt } = candidate
      if (valueAt !== undefined) {
        const tag = `${asset}\n${version}\n${valueAt}`
        const known = values.get(tag) ?? (await packageValue(whole(asset, version), valueAt))
        if (known !== undefined) values.set(tag, known)
        return known
      }
      if (within === undefined) {
        const brought = officialAt(official, asset, version)
        if (brought !== undefined) return brought.body
        const read = await assets.readVersion({ assetRef: asset, version })
        return read.kind === 'version' ? read.version.body : undefined
      }
      const tag = `${asset}\n${version}\n${within}`
      const known =
        judged.get(tag) ??
        (await packageJudged(contract(), withinDirectory(whole(asset, version), within)))
      if (known === undefined) return undefined
      judged.set(tag, known)
      places.set(`${asset}\n${known.digest}`, { version, within })
      return known.body
    },
    readerOf({ ref, digest }) {
      const at = places.get(`${ref}\n${digest}`)
      if (at !== undefined) return withinDirectory(whole(ref, at.version), at.within)
      return filesOf(officialAt(official, ref, digest)) ?? whole(ref, digest)
    },
    withinOf: (ref, digest) => places.get(`${ref}\n${digest}`),
  }
}

type DrbSelection = Pick<DrbServices, 'selection'>['selection']

async function drbTurnOf(
  selection: DrbSelection,
  access: Access<unknown>,
  key: string,
): Promise<SelectedTurn> {
  const who = { tenant: tenantText(access.tenant) as DrbTenantId, principal: access.principal }
  const answer = await selection.adopted(who, key).catch(() => ({ kind: 'unknown' }) as const)
  if (answer.kind !== 'done') return unreadable(`the DRB answered ${answer.kind}`)
  if (answer.value === null || answer.value.state !== 'usable')
    return { state: 'not-applicable', reason: 'this turn adopted nothing from a DRB' }
  const members = membersOf(answer.value.layer)
  if (typeof members === 'string') return unreadable(members)
  return { state: 'adopted', revision: answer.value.revision, members }
}

const unreadable = (reason: string): SelectedTurn => ({ state: 'unreadable', reason })

async function chosenOf(
  workspace: WorkspaceLayerPorts,
  sources: Pick<WorkspaceSources<unknown>, 'adopted'>,
  access: Access<unknown>,
  key: string,
  drb: boolean,
): Promise<Chosen> {
  try {
    if ((await sources.adopted(access, { key })).kind !== 'none') return 'workspace'
  } catch {
    return 'workspace'
  }
  const selection = workspace.drb()?.selection
  if (selection !== undefined) return drbTurnOf(selection, access, key)
  return drb ? unreadable('the DRB service is absent') : 'workspace'
}

/** A turn's selected-resource layer; `held` is the layers under it, `drb` whether the session selects a DRB now. */
export function workspaceLayer(
  workspace: WorkspaceLayerPorts,
  access: Access<unknown>,
  key: string,
  held: AssetLayers,
  drb = false,
): AssetLayers {
  const sources = workspace.sources() ?? ABSENT_SOURCES
  const asker = tenantText(access.tenant)
  const contractOf = (category: string) => workspace.contractOf(category, asker)
  const chosen = () => chosenOf(workspace, sources, access, key, drb)
  return selectedLayer({ sources, access, key, contractOf, held, chosen })
}

/** A turn's layers: the tenant's, and the selected resource's as the turn adopted it. No turn: the tenant's. */
export function turnLayers(
  tenant: AssetLayers,
  workspace: WorkspaceLayerPorts,
  access: Access<unknown>,
  key: string | null,
  drb = false,
): AssetLayers {
  if (key === null) return tenant
  const turn = workspaceLayer(workspace, access, key, tenant, drb)
  return {
    sources: [...tenant.sources, ...turn.sources],
    body: candidate =>
      inWorkspace(candidate.asset) ? turn.body(candidate) : tenant.body(candidate),
    readerOf: locator =>
      inWorkspace(locator.ref) ? turn.readerOf(locator) : tenant.readerOf(locator),
  }
}
