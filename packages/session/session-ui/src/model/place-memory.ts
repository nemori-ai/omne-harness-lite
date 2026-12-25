import { Cells } from './offered-choices.ts'
import type { SelectedResource, WorkspaceTarget } from './workspace-selection.ts'

/** A text kept on this device for each tenant. */
export type PlaceTexts = Readonly<{
  read(tenant: string): string | null
  write(tenant: string, text: string): void
}>

type NamedWorkspace = WorkspaceTarget & Readonly<{ name: string }>

/** Where a person last let a session work: without a workspace, in these with the main one first, or through a DRB. */
export type KeptPlace =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'workspaces'; workspaces: readonly [NamedWorkspace, ...NamedWorkspace[]] }>
  | Readonly<{ kind: 'drb'; drb: string; name: string }>

type Kept = Readonly<{ last: KeptPlace | null; recent: readonly string[] }>

const NOTHING: Kept = { last: null, recent: [] }
const RECENT = 8

/** Two selections with one key are the same place. */
export const placeKey = (resource: SelectedResource | null): string =>
  resource === null
    ? 'none'
    : resource.kind === 'drb'
      ? JSON.stringify([resource.drb])
      : JSON.stringify([resource.workspace, resource.instance])

export function keptPlace(resource: SelectedResource | null, name: string): KeptPlace {
  if (resource === null) return { kind: 'none' }
  if (resource.kind === 'drb') return { kind: 'drb', drb: resource.drb, name }
  const { workspace, instance } = resource
  return { kind: 'workspaces', workspaces: [{ workspace, instance, name }] }
}

export function resourceOf(place: KeptPlace): SelectedResource | null {
  switch (place.kind) {
    case 'none':
      return null
    case 'drb':
      return { kind: 'drb', drb: place.drb }
    case 'workspaces': {
      const { workspace, instance } = place.workspaces[0]
      return { kind: 'workspace', workspace, instance }
    }
  }
}

/** What a person reads for it; null without a workspace. */
export function nameOf(place: KeptPlace): string | null {
  if (place.kind === 'none') return null
  return place.kind === 'drb' ? place.name : place.workspaces[0].name
}

const recordOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
const texts = (value: unknown, keys: readonly string[]): boolean =>
  keys.every(key => typeof recordOf(value)[key] === 'string')

function isPlace(value: unknown): value is KeptPlace {
  const { kind, workspaces } = recordOf(value)
  if (kind === 'none') return true
  if (kind === 'drb') return texts(value, ['drb', 'name'])
  if (kind !== 'workspaces' || !Array.isArray(workspaces) || workspaces.length === 0) return false
  return workspaces.every(each => texts(each, ['workspace', 'instance', 'name']))
}

function parsed(text: string | null): Kept {
  if (text === null) return NOTHING
  try {
    const { last, recent } = recordOf(JSON.parse(text))
    const listed = Array.isArray(recent) ? recent.filter(each => typeof each === 'string') : []
    return { last: isPlace(last) ? last : null, recent: listed }
  } catch {
    return NOTHING
  }
}

/** The places a person used last on this device, for each tenant: the last one is where a new session starts. */
export class PlaceMemory {
  private readonly used = new Cells<Kept | null>(null)
  private readonly stored = new Map<string, Kept>()
  private readonly texts: PlaceTexts | null

  constructor(texts: PlaceTexts | null = null) {
    this.texts = texts
  }

  /** The same value until another place is used. */
  read(tenant: string): Kept {
    const known = this.used.read(tenant) ?? this.stored.get(tenant)
    if (known !== undefined) return known
    const read = parsed(this.texts?.read(tenant) ?? null)
    this.stored.set(tenant, read)
    return read
  }

  subscribe(tenant: string, listener: () => void): () => void {
    return this.used.subscribe(tenant, listener)
  }

  use(tenant: string, place: KeptPlace): void {
    const { recent } = this.read(tenant)
    const key = placeKey(resourceOf(place))
    const others = recent.filter(each => each !== key)
    const next = {
      last: place,
      recent: place.kind === 'none' ? recent : [key, ...others].slice(0, RECENT),
    }
    this.used.show(tenant, next)
    this.texts?.write(tenant, JSON.stringify(next))
  }
}
