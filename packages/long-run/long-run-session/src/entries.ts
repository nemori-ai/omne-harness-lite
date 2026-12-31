import type { Seen } from '@omne-harness/long-run-contract'
import {
  answersIn,
  blocksOf,
  describeCall,
  encodePosition,
  type Placed,
} from '@omne-harness/session-reading'
import type { SessionId } from '@omne-harness/session-contract'
import type { ChangedIn } from './ports.ts'

const PERSON = 'message.user'
const SYSTEM = 'message.system_reminder'

type Shown = Readonly<{ kind?: unknown; text?: unknown; origin?: unknown; visibility?: unknown }>
const isHidden = ({ visibility }: Shown): boolean =>
  (visibility as { toHuman?: unknown } | undefined)?.toHuman === false

/** The words of one entry as the person wrote them: not what was put into their message for the model. */
export function wordsOf(entry: unknown): string {
  return (blocksOf(entry) as readonly Shown[])
    .filter(block => block.kind === 'text' && block.origin === undefined && !isHidden(block))
    .flatMap(({ text }) => (typeof text === 'string' ? [text] : []))
    .join('\n')
    .trim()
}

type Kinded = Readonly<{ id?: unknown; kind?: unknown }>
const kindOf = (entry: unknown): unknown => (entry as Kinded | null)?.kind
const textOf = (entry: unknown): string =>
  (blocksOf(entry) as readonly Shown[])
    .flatMap(({ text }) => (typeof text === 'string' ? [text] : []))
    .join('\n')

/** What entries of a history mean to a book, in their order. */
export function seenIn(
  session: SessionId,
  placed: readonly Placed[],
  changedIn: ChangedIn,
): readonly Seen[] {
  const answers = [...Map.groupBy(placed, ({ segment }) => segment).values()].flatMap(part =>
    answersIn(part.map(({ entry }) => entry)),
  )
  return placed.flatMap(({ entry }, index): readonly Seen[] => {
    const at = encodePosition({ session, entry: String((entry as Kinded | null)?.id) })
    if (kindOf(entry) === PERSON) return [{ kind: 'word', at }]
    if (kindOf(entry) === SYSTEM) {
      const paths = changedIn(textOf(entry))
      return paths === null || paths.length === 0 ? [] : [{ kind: 'change', at, paths }]
    }
    const answer = answers[index]
    if (answer === null || answer === undefined) return []
    const { writes, path } = describeCall(answer)
    return writes && path !== null ? [{ kind: 'wrote', at, paths: [path] }] : []
  })
}
