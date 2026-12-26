import type { AttachedHere } from './attached-here.ts'
import { Cells } from './offered-choices.ts'
import type { CreatePlace } from './session-start.ts'
import type { SelectedResource, WorkspaceTarget } from './workspace-selection.ts'

export type PlaceTexts = Readonly<{
  read(tenant: string): string | null
  write(tenant: string, text: string): void
}>

type KeptWorkspace = WorkspaceTarget &
  Readonly<{ name: string; subdirectory?: string; readonly?: true }>
type KeptDrb = Readonly<{ drb: string; name: string }>
/** One of the several a session works in: a workspace, only a directory of it when it says so, or a DRB that brings its own. */
export type KeptItem = KeptWorkspace | KeptDrb

/** Where a person last let a session work: without a workspace, in these with the main one first, or through a DRB with a name of its own. */
export type KeptPlace =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'workspaces'; workspaces: readonly [KeptItem, ...KeptItem[]] }>
  | (Readonly<{ kind: 'drb' }> & KeptDrb)

type Kept = Readonly<{ last: KeptPlace | null; recent: readonly string[] }>

const NOTHING: Kept = { last: null, recent: [] }
const RECENT = 8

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

/** What a person keeps of what is attached; null when nothing is: then what they had last is kept. */
export function keptHere({ drb, places }: Pick<AttachedHere, 'drb' | 'places'>): KeptPlace | null {
  if (drb?.named === true) return { kind: 'drb', drb: drb.drb, name: drb.title }
  const items = places.flatMap(({ at, name, readonly, brought }, index): readonly KeptItem[] => {
    if (brought !== null) {
      const first = places.findIndex(each => each.brought?.drb === brought.drb)
      return first === index ? [{ drb: brought.drb, name: brought.title }] : []
    }
    if (at === null) return []
    const { workspace, instance, subdirectory } = at
    return [
      {
        workspace,
        instance,
        name,
        ...(subdirectory === null ? {} : { subdirectory }),
        ...(readonly ? { readonly } : {}),
      },
    ]
  })
  const [main, ...others] = items
  return main === undefined ? null : { kind: 'workspaces', workspaces: [main, ...others] }
}

const itemKey = (item: KeptItem): string =>
  'drb' in item ? item.drb : JSON.stringify([item.workspace, item.instance, item.subdirectory])
export const itemsOf = (place: KeptPlace): readonly KeptItem[] => {
  if (place.kind === 'none') return []
  return place.kind === 'drb' ? [{ drb: place.drb, name: place.name }] : place.workspaces
}

export function withPlace(place: KeptPlace, other: KeptPlace): KeptPlace {
  const there = itemsOf(place)
  const keys = new Set(there.map(itemKey))
  const [main, ...others] = [...there, ...itemsOf(other).filter(each => !keys.has(itemKey(each)))]
  if (main === undefined || (others.length === 0 && place.kind === 'drb')) return place
  return { kind: 'workspaces', workspaces: [main, ...others] }
}

export function startOf(place: KeptPlace): CreatePlace {
  if (place.kind === 'none') return {}
  if (place.kind === 'drb')
    return { resource: { kind: 'drb', drb: place.drb }, resourceName: place.name }
  const [main, ...others] = place.workspaces
  if (others.length > 0 || 'drb' in main || main.subdirectory !== undefined || main.readonly)
    return { places: place.workspaces }
  const { workspace, instance } = main
  return { resource: { kind: 'workspace', workspace, instance }, resourceName: main.name }
}

/** The same at a server that takes only one: the main one alone, when it can be selected by itself. */
export function startOfOne(place: KeptPlace): CreatePlace {
  const [main, ...others] = itemsOf(place)
  if (main === undefined || others.length === 0) return startOf(place)
  const alone =
    'drb' in main
      ? startOf({ kind: 'drb', ...main })
      : startOf({ kind: 'workspaces', workspaces: [main] })
  return alone.places === undefined
    ? { ...alone, leftOut: others.map(({ name }) => name) }
    : startOf(place)
}

const isRead = (item: KeptItem): boolean => 'readonly' in item && item.readonly === true

export function placeSaid(
  place: KeptPlace,
): Readonly<{ words: string; others?: string; hint: string }> | null {
  const items = itemsOf(place)
  const [main, ...others] = items
  if (main === undefined) return null
  if (others.length === 0)
    return { words: main.name, hint: `新会话从「${main.name}」开始${isRead(main) ? '，只读' : ''}` }
  const each = items.map((item, at) => {
    const said = [...(at === 0 ? ['主工作区'] : []), ...(isRead(item) ? ['只读'] : [])]
    return said.length === 0 ? item.name : `${item.name}（${said.join('，')}）`
  })
  return {
    words: main.name,
    others: `+${String(others.length)}`,
    hint: `新会话会带上：${each.join('、')}`,
  }
}

export function nameOf(place: KeptPlace): string | null {
  return itemsOf(place)[0]?.name ?? null
}

const recordOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
const texts = (value: unknown, keys: readonly string[]): boolean =>
  keys.every(key => typeof recordOf(value)[key] === 'string')

function isItem(value: unknown): value is KeptItem {
  if (texts(value, ['drb', 'name'])) return true
  const { subdirectory = '', readonly = true } = recordOf(value)
  return (
    texts(value, ['workspace', 'instance', 'name']) &&
    typeof subdirectory === 'string' &&
    readonly === true
  )
}

function isPlace(value: unknown): value is KeptPlace {
  const { kind, workspaces } = recordOf(value)
  if (kind === 'none') return true
  if (kind === 'drb') return texts(value, ['drb', 'name'])
  if (kind !== 'workspaces' || !Array.isArray(workspaces) || workspaces.length === 0) return false
  return workspaces.every(isItem)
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

  /** `picked`: what the person picked to get there; null when they changed what was there already. */
  use(tenant: string, place: KeptPlace, picked: SelectedResource | null): void {
    const { recent } = this.read(tenant)
    const key = placeKey(picked)
    const next = {
      last: place,
      recent:
        picked === null ? recent : [key, ...recent.filter(each => each !== key)].slice(0, RECENT),
    }
    this.used.show(tenant, next)
    this.texts?.write(tenant, JSON.stringify(next))
  }
}
