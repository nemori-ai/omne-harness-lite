import { useCallback, useEffect, useRef, useState } from 'react'

/** Why a read gave no answer the page can draw: none of them is an empty result. */
export type Unreadable =
  | 'denied'
  | 'basis-unavailable'
  | 'protocol-rejected'
  | 'unavailable'
  | 'uncertain'
  | 'not-sent'
  | 'changed'

/** One read as the page holds it. `refused` is an answer of the domain, not a failure to read. */
export type Reading<T> =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'refused'; outcome: string; body: unknown }>
  | Readonly<{ kind: 'unreadable'; reason: Unreadable }>

export type Answer = Readonly<{ outcome: string; body?: unknown }>

const UNREADABLE: ReadonlySet<string> = new Set([
  'denied',
  'basis-unavailable',
  'protocol-rejected',
  'unavailable',
  'uncertain',
])

export const READING: Reading<never> = { kind: 'reading' }

const basisChanged = ({ outcome, body }: Answer): boolean =>
  outcome === 'invalid' && (body as { code?: unknown } | undefined)?.code === 'stale_cursor'

export function readingOf<T>(answer: Answer): Reading<T> {
  if (answer.outcome === 'succeeded') return { kind: 'read', value: answer.body as T }
  if (basisChanged(answer)) return { kind: 'unreadable', reason: 'changed' }
  if (UNREADABLE.has(answer.outcome))
    return { kind: 'unreadable', reason: answer.outcome as Unreadable }
  return { kind: 'refused', outcome: answer.outcome, body: answer.body }
}

/** Sends one read; a body the contract refuses never leaves, and that is said, not thrown. */
export async function readOnce<T>(send: () => Promise<Answer>): Promise<Reading<T>> {
  try {
    return readingOf<T>(await send())
  } catch {
    return { kind: 'unreadable', reason: 'not-sent' }
  }
}

export const UNREADABLE_TEXT: Readonly<Record<Unreadable, string>> = {
  denied: '你没有权限看这些。',
  'basis-unavailable': '服务暂时不可用，稍后再试。',
  'protocol-rejected': '这一页与服务的版本对不上，更新之后再试。',
  unavailable: '连不上服务。',
  uncertain: '没有收到确定的答复。',
  'not-sent': '请求没有发出。',
  changed: '内容一直在变，稍后再试。',
}

/** Whether a write went out for the first time, or this asks after one not known to have landed. */
export type Sent = 'first' | 'again'

export function notWrittenText(
  reason: Unreadable,
  sent: Sent,
  verb: string,
  failed: string,
): string | undefined {
  if (reason === 'not-sent' || reason === 'protocol-rejected')
    return `${verb}没有发出：${UNREADABLE_TEXT[reason]}`
  if (reason === 'basis-unavailable' && sent === 'first') return `${failed}，稍后再试。`
  return undefined
}

/** Reads when `key` changes or on `reload`, both shown as reading; a new `quiet` round reads again behind the value
 * already shown. An answer for an earlier key is dropped, never drawn. */
export function useReading<T>(
  key: string,
  read: (signal: AbortSignal) => Promise<Answer>,
  quiet = 0,
): readonly [Reading<T>, () => void] {
  const [state, setState] = useState<Readonly<{ key: string; reading: Reading<T> }>>({
    key,
    reading: READING,
  })
  const [round, setRound] = useState(0)
  const latest = useRef(read)
  latest.current = read
  const shown = useRef<Readonly<{ key: string; round: number }>>({ key: '', round: -1 })
  useEffect(() => {
    const abort = new AbortController()
    const loud = shown.current.key !== key || shown.current.round !== round
    shown.current = { key, round }
    if (loud) setState({ key, reading: READING })
    void readOnce<T>(() => latest.current(abort.signal)).then(reading => {
      if (!abort.signal.aborted) setState({ key, reading })
    })
    return () => abort.abort()
  }, [key, round, quiet])
  const reload = useCallback(() => setRound(value => value + 1), [])
  return [state.key === key ? state.reading : READING, reload]
}
