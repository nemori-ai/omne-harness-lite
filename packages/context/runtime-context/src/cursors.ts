import type { BlockEntry, ContextBlockKey, Cursor } from '@omne-harness/runtime-context-contract'

type Standing = Readonly<{ view: number; epoch: number; eligibility: string }>
type Cut = Standing & Readonly<{ revisions: ReadonlyMap<ContextBlockKey, number> }>

export type Cursors = Readonly<{
  /** A cursor for what was just read; what was read alike at the same view has one between them. */
  cut(now: Standing, blocks: readonly BlockEntry[]): Cursor
  /** Undefined for a cursor that lapsed or was not cut here. */
  at(cursor: Cursor, now: Standing): Cut | undefined
  clear(): void
}>

/** The cursors of one reader. One that lapsed stays lapsed, so it is let go: a reader can live as long as the process. */
export function createCursors(retention: number, mint: () => string): Cursors {
  const cuts = new Map<string, Cut>()
  const lapsed = (cut: Cut, now: Standing): boolean =>
    cut.epoch !== now.epoch ||
    cut.eligibility !== now.eligibility ||
    now.view - cut.view > retention
  return {
    cut(now, blocks) {
      for (const [cursor, cut] of cuts) {
        if (lapsed(cut, now)) cuts.delete(cursor)
        else if (
          cut.view === now.view &&
          cut.revisions.size === blocks.length &&
          blocks.every(block => cut.revisions.get(block.key) === block.revision)
        )
          return { cursor }
      }
      const cursor = mint()
      cuts.set(cursor, {
        ...now,
        revisions: new Map(blocks.map(block => [block.key, block.revision])),
      })
      return { cursor }
    },
    at({ cursor }, now) {
      const cut = cuts.get(cursor)
      return cut === undefined || lapsed(cut, now) ? undefined : cut
    },
    clear: () => cuts.clear(),
  }
}
