import type { LoopPlace } from './state.ts'

/** A node's path on the graph: the maps on the way down, then the node, joined by "/". */
export const nodePath = (place: LoopPlace): string =>
  [...place.shares.map(({ map }) => map), place.node].join('/')
