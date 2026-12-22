import type { NodeId } from '@omne-harness/browser'

export type InFrame = { readonly frame: string | null; readonly node: number }

/** More nodes than one document can ever number. */
const SPAN = 2 ** 32

/** Gives the nodes of every document of a page one numbering, and keeps which frame lies in which. */
export class FrameBook {
  readonly #names: string[] = []
  readonly #around = new Map<string, string | null>()

  put(frame: string, around: string | null): void {
    if (!this.#around.has(frame)) this.#names.push(frame)
    this.#around.set(frame, around)
  }

  /** The document a frame lies in; null for the page itself. */
  around(frame: string): string | null {
    return this.#around.get(frame) ?? null
  }

  idOf(frame: string | null, node: number): NodeId {
    return frame === null ? node : (this.#names.indexOf(frame) + 1) * SPAN + node
  }

  placeOf(id: NodeId): InFrame {
    const at = Math.floor(id / SPAN)
    return { frame: this.#names[at - 1] ?? null, node: id % SPAN }
  }
}
