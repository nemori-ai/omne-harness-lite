import type { FileSkipReason, FileSkips } from '@omne-harness/execution-environment-contract'

const FIRST = 20

export function createSkips() {
  const found = new Map<FileSkipReason, { count: number; first: string[] }>()
  return {
    add(why: FileSkipReason, path: string): void {
      const kept = found.get(why) ?? { count: 0, first: [] }
      kept.count++
      if (kept.first.length < FIRST && kept.first.at(-1) !== path) kept.first.push(path)
      found.set(why, kept)
    },
    all: (): readonly FileSkips[] => [...found].map(([why, kept]) => ({ why, ...kept })),
  }
}
