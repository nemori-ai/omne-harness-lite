import type { Ask, Back, Book, Evidence, Head, Item, Seen } from './values.ts'

const isSame = (one: string, other: string): boolean =>
  one === other || one.endsWith(`/${other}`) || other.endsWith(`/${one}`)
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** Whether what was seen rests on this file: a call of it read the file, or its words name it. */
const restsOn = ({ paths, saw, again }: Evidence, path: string): boolean =>
  paths.some(own => isSame(own, path)) || `${saw}\n${again ?? ''}`.includes(nameOf(path))

function after(ask: Ask, paths: readonly string[], by: 'others' | 'self'): Ask {
  const { standing } = ask
  const evidence = standing.kind === 'met' ? standing.evidence : null
  const path = evidence === null ? undefined : paths.find(each => restsOn(evidence, each))
  if (path === undefined) return ask
  const who = by === 'others' ? 'was changed by others' : 'was written'
  const back: Back = { by, why: `${path} ${who} after you looked` }
  return { ...ask, standing: { kind: 'open', back } }
}

/** Work done since the last check is news, whatever the asks say; what the person said also starts the count of checks anew. */
function movedOn(ending: Head['ending'], kind: Seen['kind']): Head['ending'] {
  if (ending === null) return null
  return { ...ending, sight: '', sent: kind === 'word' ? 0 : ending.sent }
}

/** Takes in what was said before the person opened the book. All but the last of those words may be out of the agent's sight by now. */
export function takeOlder(book: Book, seen: readonly Seen[]): Book {
  const taken = take(book, seen)
  const isOlder = ({ kind, no }: Item) => kind === 'word' && no < taken.head.words
  return {
    ...taken,
    items: taken.items.map(item => (isOlder(item) ? { ...item, older: true } : item)),
  }
}

/** Takes what the history shows into the book: a word and a change each need an outcome, and an ask that rested on a file written since is open again. */
export function take(book: Book, seen: readonly Seen[]): Book {
  let { head, asks } = book
  const items: Item[] = [...book.items]
  for (const each of seen) {
    head = { ...head, through: each.at, ending: movedOn(head.ending, each.kind) }
    if (each.kind !== 'wrote') {
      const count = each.kind === 'word' ? 'words' : 'changes'
      const no = head[count] + 1
      head = { ...head, [count]: no }
      const paths = each.kind === 'change' ? [...each.paths] : []
      items.push({ kind: each.kind, no, at: each.at, paths, became: null })
    }
    if (each.kind !== 'word')
      asks = asks.map(ask => after(ask, each.paths, each.kind === 'change' ? 'others' : 'self'))
  }
  return { head, asks, items }
}
