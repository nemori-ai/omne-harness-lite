import {
  FILE_VIEW_PROVIDER,
  MOST_WRITES_ITEM,
  mostWritesOf,
} from '@omne-harness/file-view-contract'
import { attachWhile, type Reader, type ScopeSource } from '@omne-harness/shell-contract'

type Row = Readonly<{
  view: Readonly<{ item: string; kind: string; effective?: object }>
}>
type Snapshot =
  | Readonly<{ kind: 'read'; holdings: readonly Readonly<{ rows: readonly Row[] }>[] }>
  | Readonly<{ kind: 'reading' | 'unreadable' }>
type SettingsView = Readonly<{ getSnapshot: () => Snapshot; read: () => void; close: () => void }>

/** What this module asks of whoever keeps settings: those one provider declared, as they are set now. */
export type SettingsKeeper = Readonly<{
  openIndependent: (tenant: string, providerId: string) => SettingsView
}>

type Held = Readonly<{ kind?: unknown; value?: unknown; lexeme?: unknown }>
const held = (value: unknown): Held => (typeof value === 'object' && value !== null ? value : {})

export function mostWritesIn(settings: Pick<SettingsView, 'getSnapshot'> | undefined): number {
  const snapshot = settings?.getSnapshot()
  if (snapshot?.kind !== 'read') return mostWritesOf(undefined)
  const views = snapshot.holdings.flatMap(({ rows }) => rows.map(({ view }) => view))
  const item = views.find(view => view.item === MOST_WRITES_ITEM && view.kind === 'ordinary')
  const { kind, value } = held(held(item?.effective).value)
  const number = held(value)
  return mostWritesOf(
    kind === 'set' && number.kind === 'number' ? Number(number.lexeme) : undefined,
  )
}

/** Reads what was set as soon as there is somebody it is set for, so that a save does not wait for it. */
export function followSettings(keeper: Reader<SettingsKeeper>, scope: ScopeSource) {
  let settings: SettingsView | undefined
  const stop = attachWhile(keeper, keeps => {
    const follow = (): void => {
      settings?.close()
      const tenant = scope.get()
      settings =
        tenant === undefined ? undefined : keeps.openIndependent(tenant, FILE_VIEW_PROVIDER)
      settings?.read()
    }
    const unfollow = scope.subscribe(follow)
    follow()
    return () => {
      unfollow()
      settings?.close()
      settings = undefined
    }
  })
  return { mostWrites: () => mostWritesIn(settings), stop }
}
