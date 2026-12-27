import type { FileSource } from '@omne-harness/file-view-contract'
import { useCallback, useSyncExternalStore } from 'react'
import type { PreviewSurface } from '../model/preview-files.ts'
import type { PreviewTab } from '../model/preview-tabs.ts'

const sourcesOf = (tabs: readonly PreviewTab[]): readonly FileSource[] =>
  tabs.flatMap(tab => (tab.target.kind === 'file' ? [tab.target.file.source] : []))

/** The name of an open file, and where it is from while another open one has the same name. */
export function FileTitle({
  source,
  tabs,
}: Readonly<{ source: FileSource; tabs: readonly PreviewTab[] }>) {
  const watch = useCallback(
    (listener: () => void) => {
      const stops = sourcesOf(tabs).map(each => each.watch(listener))
      return () => {
        for (const stop of stops) stop()
      }
    },
    [tabs],
  )
  const { name, origin } = useSyncExternalStore(watch, source.facts)
  const shared = useSyncExternalStore(
    watch,
    () => sourcesOf(tabs).filter(each => each.facts().name === name).length > 1,
  )
  return shared ? <TitleOf name={name} origin={origin} /> : name
}

const TitleOf = ({ name, origin }: Readonly<{ name: string; origin: string }>) => (
  <>
    {name} <small className="omne-preview-origin">{origin}</small>
  </>
)

export function SurfaceTitle({
  surface: { identity, title, origin },
  tabs,
}: Readonly<{ surface: PreviewSurface; tabs: readonly PreviewTab[] }>) {
  const isShared = tabs.some(
    ({ target }) =>
      target.kind === 'surface' &&
      target.surface.title === title &&
      target.surface.identity !== identity,
  )
  return isShared ? <TitleOf name={title} origin={origin} /> : title
}
