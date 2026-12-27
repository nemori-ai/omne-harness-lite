import type { HistoryEntry } from '@omne-harness/session-contract'

type Tree = HistoryEntry['payload']

// The arguments of a call are a JSON value in its tagged form, and the log keeps that as data: the
// tags are read here as members of objects.
const member = (tree: Tree | undefined, key: string): Tree | undefined =>
  tree?.kind === 'object' ? tree.entries.find(entry => entry.key === key)?.value : undefined
const stringAt = (tree: Tree | undefined, key: string): string | null => {
  const found = member(tree, key)
  return found?.kind === 'string' ? found.value : null
}
const itemsAt = (tree: Tree, key: string): readonly Tree[] => {
  const found = member(tree, key)
  return found?.kind === 'array' ? found.items : []
}

function leafOf(value: Tree, kind: string | null): string {
  if (kind === 'number') return stringAt(value, 'lexeme') ?? ''
  const stated = member(value, 'value')
  if (stated?.kind === 'string') return stated.value
  return stated?.kind === 'boolean' ? String(stated.value) : 'null'
}

function linesOf(path: string, value: Tree): readonly string[] {
  const kind = stringAt(value, 'kind')
  if (kind === 'object')
    return itemsAt(value, 'entries').flatMap(entry => {
      const key = stringAt(entry, 'key') ?? ''
      const held = member(entry, 'value')
      return held === undefined ? [] : linesOf(path === '' ? key : `${path}.${key}`, held)
    })
  if (kind === 'array')
    return itemsAt(value, 'items').flatMap((item, at) => linesOf(`${path}[${String(at)}]`, item))
  const leaf = leafOf(value, kind)
  return [path === '' ? leaf : `${path}: ${leaf}`]
}

/** A tool call as text: the tool on one line, then every value on lines of its own, as it was written. */
export function callText(block: Tree): string | null {
  const name = stringAt(block, 'name')
  if (name === null) return null
  const raw = stringAt(block, 'raw')
  const given = member(block, 'arguments')
  const lines = raw !== null ? [raw] : given === undefined ? [] : linesOf('', given)
  return [name, ...lines].join('\n')
}
