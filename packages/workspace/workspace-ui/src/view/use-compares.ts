import { useSyncExternalStore } from 'react'
import type { ComparesFiles, CompareFiles } from '../ports.ts'

/** What draws two versions of a file now; null while nobody does. */
export const useCompares = ({ get, subscribe }: ComparesFiles): CompareFiles | null =>
  useSyncExternalStore(subscribe, get)?.compare ?? null
