export type BoundPath =
  | Readonly<{ ok: true; path: string }>
  | Readonly<{ ok: false; reason: 'empty' | 'nul' | 'absolute' | 'outside' | 'scope-root' }>

/** A path a caller gives to an operation of a directory member, read as relative to the member's scope. Leaving the scope is refused by the letters alone: no link is followed and no spelling is folded. / */
export function bindDirectoryPath(root: string, input: string): BoundPath {
  if (input.length === 0) return { ok: false, reason: 'empty' }
  if (input.includes('\0')) return { ok: false, reason: 'nul' }
  if (/^([/\\~]|[A-Za-z]:)/u.test(input)) return { ok: false, reason: 'absolute' }
  const parts: string[] = []
  for (const segment of input.split(/[\\/]+/u)) {
    if (segment === '' || segment === '.') continue
    if (segment !== '..') parts.push(segment)
    else if (parts.pop() === undefined) return { ok: false, reason: 'outside' }
  }
  if (parts.length === 0) return { ok: false, reason: 'scope-root' }
  return { ok: true, path: `${root.replace(/\/+$/u, '')}/${parts.join('/')}` }
}
