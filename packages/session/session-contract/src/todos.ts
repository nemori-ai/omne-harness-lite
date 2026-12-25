import type { CommitReceipt, SessionWork } from './faces.ts'
import type { SessionId, SessionRevision, TodoItemId } from './identity.ts'

export type TodoItem = Readonly<{
  id: TodoItemId
  text: string
  status: 'pending' | 'completed' | 'removed'
  createdAt: SessionRevision
  changedAt: SessionRevision
}>
/** A pending item as it goes along with the work: the same identity in the session that goes on. */
export type CarriedTodo = Pick<TodoItem, 'id' | 'text'>
/** Pending items that did not go along: how many there were at the handoff, and the session they stayed in. */
export type TodosLeft = Readonly<{ session: SessionId; count: number }>
export type VisibleTodoItem = TodoItem & Readonly<{ status: 'pending' | 'completed' }>
export type TodoMutationReceipt = Readonly<{ receipt: CommitReceipt; item: TodoItem }>
export type TodoPageCursor = Readonly<{
  tenant: string
  session: SessionId
  revision: SessionRevision
  after: TodoItemId
}>
export type TodoPage = Readonly<{
  revision: SessionRevision
  items: readonly VisibleTodoItem[]
  next: TodoPageCursor | null
  left?: readonly TodosLeft[]
}>
export type SessionTodos<P> = Pick<
  SessionWork<P>,
  'addTodo' | 'removeTodo' | 'markTodoComplete' | 'listTodos'
>

const TODO_ID = /^todo_[a-f0-9]{64}$/u

export const validTodoId = (id: unknown): id is TodoItemId =>
  typeof id === 'string' && TODO_ID.test(id)

export function validTodoText(text: unknown): text is string {
  return (
    typeof text === 'string' && text.trim().length > 0 && Buffer.byteLength(text, 'utf8') <= 4096
  )
}
