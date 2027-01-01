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
import { workspaceCodec, type Access } from '@omne-harness/legal-identity'
import type { DrbId, DrbServices, TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import type { WorkspaceSources } from '@omne-harness/workspace-contract'
import { tenantText } from '../../entry/tenant-scope.ts'
import { selectedLayer, type Chosen } from './selected-layer.ts'
import {
  adoptMembers,
  memberFor,
  membersOf,
  selectionKey,
  type MemberPorts,
  type SelectedMember,
  type SelectedTurn,
} from './selected-turns.ts'
import type { SelectedNow, TurnScope } from './turn.ts'

/** Where a turn's selected-resource layer comes from, looked up at each call. */
export type WorkspaceLayerPorts = Readonly<{
  sources(): WorkspaceSources<unknown> | undefined
  contractOf(category: string, asker: CategoryAsker): BodyContract | undefined
  drb(): Pick<DrbServices, 'selection'> | undefined
}> &
  MemberPorts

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

export const turnScopeIn = (scope: unknown): TurnScope | null => (scope ?? null) as TurnScope | null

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

export function officialAt(official: OfficialAssets, asset: string, version: string) {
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

type Answer = Awaited<ReturnType<DrbServices['selection']['adopt']>>

const unreadable = (reason: string): SelectedTurn => ({ state: 'unreadable', reason })
const NOTHING_ADOPTED: SelectedTurn = { state: 'not-applicable', reason: 'nothing adopted' }
const UNKNOWN = { kind: 'unknown' } as const

type Reading = Readonly<{
  workspace: WorkspaceLayerPorts
  sources: Pick<WorkspaceSources<unknown>, 'adopted'>
  access: Access<unknown>
  key: string
}>

/** The workspace that stood alone when the run began stays as it was read then, beside others too. */
async function asRead(
  { sources, access, key }: Reading,
  members: readonly SelectedMember[],
): Promise<readonly SelectedMember[]> {
  const first = await sources.adopted(access, { key })
  if (first.kind !== 'adopted') return members
  const { instance } = first.reading
  return members.map(member =>
    member.kind === 'workspace' && member.instance === instance ? { ...member, read: key } : member,
  )
}

async function turnOfAnswer(
  reading: Reading,
  answer: Answer,
  adopting: boolean,
): Promise<SelectedTurn> {
  const { workspace, access, key } = reading
  if (answer.kind !== 'done') return unreadable(`the DRB answered ${answer.kind}`)
  if (answer.value.state !== 'usable') return NOTHING_ADOPTED
  const { revision, layer, lacking } = answer.value
  const given = membersOf(layer)
  if (typeof given === 'string') return unreadable(given)
  const members = await asRead(reading, given)
  const adopted = adopting ? await adoptMembers(workspace, access, members, key) : undefined
  if (adopted?.kind === 'failed') return unreadable(adopted.reason)
  return { state: 'adopted', revision, members, lacking: lacking.length > 0 }
}

async function drbTurnOf(
  reading: Reading,
  { drb, revision }: Extract<SelectedNow, { kind: 'drb' }>,
): Promise<SelectedTurn> {
  const { workspace, access } = reading
  const selection = workspace.drb()?.selection
  if (selection === undefined) return unreadable('the DRB service is absent')
  const who = { tenant: tenantText(access.tenant) as DrbTenantId, principal: access.principal }
  const key = selectionKey(reading.key, revision)
  const read = await selection.adopted(who, key).catch(() => UNKNOWN)
  if (read.kind !== 'done') return unreadable(`the DRB answered ${read.kind}`)
  if (read.value !== null) return turnOfAnswer(reading, { kind: 'done', value: read.value }, false)
  const adopted = await selection.adopt(who, drb as DrbId, key).catch(() => UNKNOWN)
  return turnOfAnswer(reading, adopted, true)
}

async function oneTurnOf(
  { workspace, sources, access, key }: Reading,
  { workspace: selected, instance }: Extract<SelectedNow, { kind: 'workspace' }>,
): Promise<Chosen> {
  const first = await sources.adopted(access, { key })
  if (first.kind === 'unavailable') return 'workspace'
  if (first.kind === 'adopted' && first.reading.instance === instance) return 'workspace'
  const encoded = workspaceCodec.encode(selected)
  if (!encoded.ok) return unreadable('the selected workspace is not minted by its codec')
  const source = memberFor(encoded.value, instance)
  const alone = { kind: 'workspace', key: source, workspace: selected, instance } as const
  const member = first.kind === 'none' ? { ...alone, read: key } : alone
  const adopted = await adoptMembers(workspace, access, [member], key)
  if (adopted.kind === 'failed') return unreadable(adopted.reason)
  if (first.kind === 'none') return 'workspace'
  return { state: 'adopted', revision: 0, members: [member], lacking: false }
}

async function chosenOf(reading: Reading, selected: SelectedNow): Promise<Chosen> {
  switch (selected.kind) {
    case 'none':
      return NOTHING_ADOPTED
    case 'workspace':
      return oneTurnOf(reading, selected)
    case 'drb':
      return drbTurnOf(reading, selected)
  }
}

type Read = Pick<WorkspaceSources<unknown>, 'adopted' | 'open'>

/** A layer is made for one reading, and goes with it: what it reads of a workspace it reads once, however often it is asked. */
function readOnce(sources: Read): Read {
  const asked: Record<string, Promise<unknown>> = {}
  const once = <T extends Readonly<{ kind: string }>>(
    what: unknown,
    lasts: string,
    read: () => Promise<T>,
  ): Promise<T> => {
    const name = JSON.stringify(what)
    const known = asked[name] as Promise<T> | undefined
    if (known !== undefined) return known
    const forget = () => void delete asked[name]
    const answer = read()
    asked[name] = answer
    answer.then(({ kind }) => kind === lasts || forget(), forget)
    return answer
  }
  return {
    adopted: (access, input) =>
      once(['adopted', input.key], 'adopted', () => sources.adopted(access, input)),
    open: (access, input) =>
      once(['open', input.key, input.at], 'bytes', () => sources.open(access, input)),
  }
}

/** The selected-resource layer of a turn, as what the session has selected now gives it; `held` is the layers under it. */
export function workspaceLayer(
  workspace: WorkspaceLayerPorts,
  access: Access<unknown>,
  { key, selected }: TurnScope,
  held: AssetLayers,
): AssetLayers {
  const sources = readOnce(workspace.sources() ?? ABSENT_SOURCES)
  const asker = tenantText(access.tenant)
  const contractOf = (category: string) => workspace.contractOf(category, asker)
  let asked: Promise<Chosen> | undefined
  const chosen = () =>
    (asked ??= chosenOf({ workspace, sources, access, key }, selected).catch(cause =>
      unreadable(`the selected resource threw: ${String(cause)}`),
    ))
  return selectedLayer({ sources, access, key, contractOf, held, chosen })
}

export function turnLayers(
  tenant: AssetLayers,
  workspace: WorkspaceLayerPorts,
  access: Access<unknown>,
  scope: TurnScope | null,
): AssetLayers {
  if (scope === null) return tenant
  const turn = workspaceLayer(workspace, access, scope, tenant)
  return {
    sources: [...tenant.sources, ...turn.sources],
    body: candidate =>
      inWorkspace(candidate.asset) ? turn.body(candidate) : tenant.body(candidate),
    readerOf: locator =>
      inWorkspace(locator.ref) ? turn.readerOf(locator) : tenant.readerOf(locator),
  }
}
