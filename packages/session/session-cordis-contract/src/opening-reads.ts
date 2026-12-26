import { tenantCodec } from '@omne-harness/legal-identity'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import type { MentionGiven } from './mention-sources.ts'

const KEPT_MS = 60_000
const KEPT_MOST = 16

type Read<T> = Readonly<{ value: Promise<T | null>; end: () => void }>
export type OnceAnOpening<T> = (
  given: Pick<MentionGiven, 'tenant' | 'session' | 'signal'>,
  opening: string,
  read: (signal: AbortSignal) => Promise<T | null>,
) => Promise<T | null>

/** What takes long to read is read once for one opening of a list, not at every letter, and is not begun again when a letter is overtaken by the next. Null, and what throws, is not kept. */
export function onceAnOpening<T>(): OnceAnOpening<T> {
  const held = new Map<string, Read<T>>()

  function begin(key: string, read: (signal: AbortSignal) => Promise<T | null>): Read<T> {
    const over = new AbortController()
    const end = (): void => {
      clearTimeout(timer)
      if (held.get(key) === begun) held.delete(key)
      over.abort()
    }
    const timer = setTimeout(end, KEPT_MS)
    timer.unref()
    const begun: Read<T> = { value: read(over.signal), end }
    held.set(key, begun)
    begun.value.then(
      value => {
        if (value === null) end()
      },
      () => end(),
    )
    const [oldest] = held.values()
    if (held.size > KEPT_MOST) oldest?.end()
    return begun
  }

  return async ({ tenant, session, signal }, opening, read) => {
    const whose = tenantCodec.encode(tenant)
    if (!whose.ok) return null
    const key = JSON.stringify([whose.value, session, opening])
    const { value } = held.get(key) ?? begin(key, read)
    const answer = await unlessAborted(value, signal)
    return answer === ABORTED ? null : answer
  }
}
