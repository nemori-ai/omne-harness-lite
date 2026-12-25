import { savedLoopOfRun } from './loop-selection.ts'
import type { CarriedTodo, TodosLeft } from './todos.ts'
import type { CarriedChild, CarriedState, DeclarationChange, WorkSnapshot } from './values.ts'

/** The most bytes the to-dos of a handoff may take in the command that creates the successor. */
export const CARRIED_TODO_BYTES = 32 * 1024

type Declared<K extends DeclarationChange['kind']> = Extract<DeclarationChange, { kind: K }>
type Labelled = Pick<WorkSnapshot, 'changes' | 'creation' | 'spokenTitle'>

function lastChange<K extends 'title' | 'pinned'>(
  snapshot: Labelled,
  kind: K,
): Declared<K> | undefined {
  return snapshot.changes?.findLast((change): change is Declared<K> => change.kind === kind)
}

const titleNow = (snapshot: Labelled): string | undefined =>
  lastChange(snapshot, 'title')?.value ?? snapshot.creation.title ?? snapshot.spokenTitle

const pinnedNow = (snapshot: Labelled): boolean =>
  lastChange(snapshot, 'pinned')?.value ?? snapshot.creation.pinned === true

const bytesOf = (todo: CarriedTodo): number => Buffer.byteLength(JSON.stringify(todo), 'utf8')

/** The first items that fit, the oldest before the rest. */
function fitting(todos: readonly CarriedTodo[]): readonly CarriedTodo[] {
  let room = CARRIED_TODO_BYTES
  const over = todos.findIndex(todo => (room -= bytesOf(todo)) < 0)
  return over === -1 ? todos : todos.slice(0, over)
}

function todosOf(
  snapshot: Pick<WorkSnapshot, 'session' | 'creation' | 'todos'>,
): Pick<CarriedState, 'todos' | 'todosLeft'> {
  const pending = (snapshot.todos ?? [])
    .filter(todo => todo.status === 'pending')
    .map(({ id, text }) => ({ id, text }))
  const todos = fitting(pending)
  const count = pending.length - todos.length
  const left: readonly TodosLeft[] = [
    ...(snapshot.creation.todosLeft ?? []),
    ...(count === 0 ? [] : [{ session: snapshot.session, count }]),
  ]
  return {
    ...(todos.length === 0 ? {} : { todos }),
    ...(left.length === 0 ? {} : { todosLeft: left }),
  }
}

/** The children of the work of a session: the ones that came along with it, then its own. */
export const childrenOf = ({
  session,
  children = [],
  broughtChildren = [],
}: Pick<WorkSnapshot, 'session' | 'children' | 'broughtChildren'>): readonly CarriedChild[] => [
  ...broughtChildren,
  ...children.map(child => ({ session: child, parent: session })),
]

/** What goes along with the work of a session as it stands now; undefined when nothing does. */
export function carriedFrom(
  snapshot: Labelled &
    Pick<WorkSnapshot, 'session' | 'todos' | 'run' | 'children' | 'broughtChildren'>,
): CarriedState | undefined {
  const title = titleNow(snapshot)
  const initialLoop = savedLoopOfRun(snapshot)
  const children = childrenOf(snapshot)
  const carried: CarriedState = {
    ...(title === undefined ? {} : { title }),
    ...(pinnedNow(snapshot) ? { pinned: true } : {}),
    ...(initialLoop === undefined ? {} : { initialLoop }),
    ...(children.length === 0 ? {} : { children }),
    ...todosOf(snapshot),
  }
  return Object.keys(carried).length === 0 ? undefined : carried
}
