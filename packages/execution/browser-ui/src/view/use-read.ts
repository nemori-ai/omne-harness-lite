import type { BlockRead } from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { BrowserWatch } from '../model/watch.ts'

/** A read made again each time the server says the tabs may have changed; the last value stays shown while it is made. */
export function useRead<T>(
  watch: BrowserWatch,
  load: () => Promise<BlockRead<T>>,
): readonly [BlockRead<T>, () => void] {
  const seen = useSyncExternalStore(watch.subscribe, watch.getSeen)
  useEffect(() => watch.retain(), [watch])
  const [asked, setAsked] = useState(0)
  const [read, setRead] = useState<BlockRead<T>>({ kind: 'reading' })
  const loading = useRef(load)
  loading.current = load
  useEffect(() => {
    let live = true
    void loading.current().then(value => {
      if (live) setRead(value)
    })
    return () => {
      live = false
    }
  }, [seen, asked])
  return [read, () => setAsked(count => count + 1)] as const
}
