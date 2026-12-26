import { placeOfPick, type AttachedHere, type PlaceHere } from './attached-here.ts'
import type { PickHow } from './place-change.ts'
import { itemsOf, placeKey, type KeptPlace } from './place-memory.ts'
import type { SelectedResource } from './workspace-selection.ts'

export type PlaceAct = 'replace' | 'main' | 'read-only' | 'writable' | 'detach' | 'open-drb'
/** `why`: why it cannot be done now, for a person; null when it can. `note`: what is to be known before it is done. */
export type PlaceAction = Readonly<{
  act: PlaceAct
  label: string
  why: string | null
  note?: string
}>

export const READ_ONLY_LIMIT = '命令跑起来之后自己写到哪里，核不到'

const IS_MAIN = '它已经是主工作区'
const ONLY_MAIN = '换的是主工作区，这一个先拿掉再挂别的'

const broughtBy = (title: string): string => `它是「${title}」带来的，要去那一份里改`

/** What a person can do on one of the workspaces attached, in the order of the menu. What cannot be done now stays and says why. */
export function placeActions(
  { drb, places }: Pick<AttachedHere, 'drb' | 'places'>,
  place: PlaceHere,
): readonly PlaceAction[] {
  const isMain = place === places[0]
  const brought = place.brought === null ? null : broughtBy(place.brought.title)
  return [
    { act: 'replace', label: '换成别的…', why: isMain ? brought : ONLY_MAIN },
    { act: 'main', label: '设为主工作区', why: isMain ? IS_MAIN : brought },
    place.writable
      ? { act: 'read-only', label: '只当参考，不许改', why: brought, note: READ_ONLY_LIMIT }
      : { act: 'writable', label: '改成能写', why: brought },
    { act: 'detach', label: '拿掉', why: brought },
    ...(drb === null ? [] : [{ act: 'open-drb', label: '打开这份 DRB', why: null } as const]),
  ]
}

export type PickedRow = Readonly<{
  kind: 'workspace' | 'drb' | 'directory' | 'none'
  at: 'main' | 'beside' | null
}>

/** What a pick does now, as the foot of the picker says it; null when it changes nothing. `count`: how many are attached. */
export function effectOf(how: PickHow, { kind, at }: PickedRow, count: number): string | null {
  if (at === 'main') return null
  if (kind === 'none') return count === 0 ? '不限目录' : '挂着的都不留，不限目录'
  if (count === 0) return '挂上它'
  if (kind === 'drb' && how === 'replace') return '整份换成它，挂着的都不留'
  if (at === 'beside') return how === 'replace' ? '设为主，一个都不拿掉' : null
  if (how === 'attach') return '再挂上它'
  return count === 1 ? '换成它' : '换下主工作区，别的留着'
}

/** What the picker is over: where each row stands in it, and what a pick would do. `hasOther`: one can be put in place, and beside. */
export type PickStanding = Readonly<{
  at: (resource: SelectedResource | null) => PickedRow['at']
  effect: (how: PickHow, row: PickedRow) => string | null
  hasOther: boolean
}>

/** Over a session. `selected`: the key of what it selects. `here`: what it has attached; null when one place is all there can be. */
export function standingIn(selected: string | null, here: AttachedHere | null): PickStanding {
  if (here === null)
    return {
      at: resource => (placeKey(resource) === selected ? 'main' : null),
      effect: (_how, { at }) => (at === null ? '换成它' : null),
      hasOther: false,
    }
  const { places } = here
  return {
    at(resource) {
      if (placeKey(resource) === selected && resource?.kind !== 'workspace') return 'main'
      if (resource?.kind === 'drb')
        return places.some(({ brought }) => brought?.drb === resource.drb) ? 'beside' : null
      const place = placeOfPick(here, resource)
      if (place === undefined) return null
      return place === places[0] ? 'main' : 'beside'
    },
    effect: (how, row) => effectOf(how, row, places.length),
    hasOther: places.length > 0,
  }
}

/** Over what new sessions start with. `several`: they can start with more than one. */
export function standingNew(last: KeptPlace | null, several: boolean): PickStanding {
  const items = last === null ? [] : itemsOf(last)
  const keys = items.map(item =>
    placeKey('drb' in item ? { kind: 'drb', ...item } : { kind: 'workspace', ...item }),
  )
  return {
    at(resource) {
      if (resource === null) return last === null || last.kind === 'none' ? 'main' : null
      const at = keys.indexOf(placeKey(resource))
      return at === -1 ? null : at === 0 ? 'main' : 'beside'
    },
    effect(how, { kind, at }) {
      if (how === 'attach') return at !== null || kind === 'none' ? null : '再带上它'
      if (kind === 'none') return at === null ? '新会话不选工作区，不限目录' : null
      if (items.length === 1 && at === 'main') return null
      return items.length > 1 ? '新会话只从它开始' : '新会话从它开始'
    },
    hasOther: several && items.length > 0,
  }
}
