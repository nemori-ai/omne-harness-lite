import type { Reader } from '@omne-harness/shell-contract'
import { useSyncExternalStore } from 'react'

/** What is on an optional point now; the component draws again when it comes or goes. */
export function useReader<T>(reader: Reader<T>): T | undefined {
  return useSyncExternalStore(
    listener => reader.subscribe(listener),
    () => reader.get(),
  )
}
