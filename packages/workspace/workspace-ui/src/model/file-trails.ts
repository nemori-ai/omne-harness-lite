import type { WorkspaceRecordedChangeBody } from '@omne-harness/workspace-protocol'
import { isIn, movedTo, type Move } from './change-names.ts'
import type { WatchedInstance } from './file-watch.ts'

/** Something left a path, or was written there. `isPast`: before anything of the instance was known here. */
export type TrailStep = (
  | Readonly<{ kind: 'moved' } & Move>
  | Readonly<{ kind: 'removed' | 'written'; path: string }>
) &
  Readonly<{ name: string; isPast: boolean }>

/** Where a file is. `apart`: it left its path without a trace, and what is at that path now is another. */
export type Whereabouts = Readonly<{ path: string; apart: string | null }>

const taken = (step: TrailStep): string => (step.kind === 'moved' ? step.to : step.path)

/** `isLost`: what leaves its path from then on is another. `isWritten`: it is the same file with another mark. */
export function followed(
  from: Whereabouts,
  steps: readonly TrailStep[],
  isLost = false,
): Readonly<{ where: Whereabouts; isWritten: boolean }> {
  let { path } = from
  let isWritten = false
  if (from.apart !== null) return { where: from, isWritten }
  for (const step of steps) {
    const there = step.kind === 'moved' ? movedTo(path, step) : null
    if (step.kind === 'written') isWritten ||= step.path === path
    else if (there !== null && !step.isPast && !isLost) path = there
    else if (there !== null || isIn(path, taken(step)))
      return { where: { path, apart: step.name }, isWritten }
  }
  return { where: { path, apart: null }, isWritten }
}

type Listener = (at: WatchedInstance) => void

const keyOf = ({ tenant, workspace, instance }: WatchedInstance): string =>
  JSON.stringify([tenant, workspace, instance])

/** What left its path in the instances looked at here, each once and in the order of the record. */
export class FileTrails {
  readonly #readRecord: (at: WatchedInstance) => Promise<void>
  readonly #steps = new Map<string, TrailStep[]>()
  readonly #saidAhead = new Map<string, Move[]>()
  readonly #listeners = new Set<Listener>()

  constructor(readRecord: (at: WatchedInstance) => Promise<void>) {
    this.#readRecord = readRecord
  }

  readonly subscribe = (listener: Listener): (() => void) => {
    const own: Listener = at => listener(at)
    this.#listeners.add(own)
    return () => void this.#listeners.delete(own)
  }

  readOn(at: WatchedInstance): Promise<void> {
    return this.#readRecord(at)
  }

  count(at: WatchedInstance): number {
    return this.#steps.get(keyOf(at))?.length ?? 0
  }

  since(at: WatchedInstance, count: number): readonly TrailStep[] {
    return this.#steps.get(keyOf(at))?.slice(count) ?? []
  }

  recorded(
    at: WatchedInstance,
    changes: readonly WorkspaceRecordedChangeBody[],
    isPast: boolean,
  ): void {
    const steps = changes.flatMap(({ position, files }) =>
      files.flatMap((file, index): TrailStep[] => {
        const told = { name: `${String(position)}.${String(index)}`, isPast }
        if (file.kind === 'removed') return [{ kind: 'removed', path: file.path, ...told }]
        if (file.kind === 'written') return [{ kind: 'written', path: file.path, ...told }]
        if (file.kind !== 'moved' || this.#wasSaid(at, file)) return []
        return [{ kind: 'moved', from: file.from, to: file.path, ...told }]
      }),
    )
    this.#add(at, steps)
  }

  /** Whoever made a move, or was told of it, says so. The record tells of it as a rule, and it is counted once. */
  async said(at: WatchedInstance, { from, to }: Move): Promise<void> {
    await this.readOn(at)
    const isKnown = this.since(at, 0).some(
      step => step.kind === 'moved' && step.from === from && step.to === to && !step.isPast,
    )
    if (!isKnown) this.found(at, { from, to })
  }

  /** The file is there now. A record of it, if one comes, is the same move. */
  found(at: WatchedInstance, { from, to }: Move): void {
    const key = keyOf(at)
    this.#saidAhead.set(key, [...(this.#saidAhead.get(key) ?? []), { from, to }])
    this.#add(at, [{ kind: 'moved', from, to, name: crypto.randomUUID(), isPast: false }])
  }

  #wasSaid(at: WatchedInstance, moved: Readonly<{ from: string; path: string }>): boolean {
    const ahead = this.#saidAhead.get(keyOf(at)) ?? []
    const index = ahead.findIndex(({ from, to }) => from === moved.from && to === moved.path)
    if (index === -1) return false
    this.#saidAhead.set(keyOf(at), ahead.toSpliced(index, 1))
    return true
  }

  #add(at: WatchedInstance, steps: readonly TrailStep[]): void {
    if (steps.length === 0) return
    const key = keyOf(at)
    this.#steps.set(key, [...(this.#steps.get(key) ?? []), ...steps])
    for (const listener of this.#listeners) listener(at)
  }
}
