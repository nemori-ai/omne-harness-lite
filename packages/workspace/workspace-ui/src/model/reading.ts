import { readRefusal } from './words.ts'

/** What was read of something. `behind`: why it may be old by now; null when nothing says so. */
export type Reading<T> =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'unreadable'; reason: string }>
  | Readonly<{ kind: 'read'; value: T; behind: string | null }>
export type Answered<T> = Exclude<Reading<T>, { kind: 'unread' }>

export const UNREAD = { kind: 'unread' } as const

export async function answered<T>(
  call: () => Promise<Readonly<{ outcome: string; body?: unknown }>>,
): Promise<Answered<T>> {
  const { outcome, body } = await call().catch(() => ({ outcome: 'unavailable', body: undefined }))
  return outcome === 'succeeded'
    ? { kind: 'read', value: body as T, behind: null }
    : { kind: 'unreadable', reason: readRefusal(outcome) }
}

/** What was read before stays where it cannot be read now, and says that it may be old. */
export const over = <T>(before: Reading<T>, now: Answered<T>): Reading<T> =>
  now.kind === 'unreadable' && before.kind === 'read'
    ? { ...before, behind: `${now.reason}，看到的可能是旧的。` }
    : now
