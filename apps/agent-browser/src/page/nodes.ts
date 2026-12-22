/** The numbers by which the driver speaks of nodes. A number names one node of this document and is never used again. */
const ids = new WeakMap<Node, number>()
const nodes = new Map<number, WeakRef<Node>>()
let next = 1

export function idOf(node: Node): number {
  const known = ids.get(node)
  if (known !== undefined) return known
  const id = next
  next += 1
  ids.set(node, id)
  nodes.set(id, new WeakRef(node))
  return id
}

export function nodeOf(id: number): Node | undefined {
  const node = nodes.get(id)?.deref()
  if (node === undefined) nodes.delete(id)
  return node?.isConnected === true ? node : undefined
}

export function elementOf(id: number): HTMLElement | undefined {
  const node = nodeOf(id)
  const element = node?.nodeType === 3 ? node.parentElement : node
  return element?.nodeType === 1 ? (element as HTMLElement) : undefined
}
