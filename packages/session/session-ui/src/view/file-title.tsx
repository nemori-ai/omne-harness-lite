import type { FileSource } from '@omne-harness/file-view-contract'
import { useCallback, useSyncExternalStore } from 'react'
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
  return shared ? (
    <>
      {name} <small className="omne-preview-origin">{origin}</small>
    </>
  ) : (
    name
  )
}
