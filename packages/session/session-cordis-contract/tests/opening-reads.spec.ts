import { onceAnOpening, type MentionGiven } from '@omne-harness/session-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

function tenant(digit: string): TenantId {
  const [organization, account] = ['org_', 'acc_'].map(kind => `${kind}${digit.repeat(26)}`)
  const parsed = tenantCodec.parse(JSON.stringify({ organization, account }))
  if (!parsed.ok) throw new Error('no tenant')
  return parsed.value
}
const [T1, T2] = [tenant('1'), tenant('2')]

const as = (over: Partial<MentionGiven> = {}): MentionGiven => ({
  principal: 'p',
  tenant: T1,
  session: 's1' as never,
  roots: [],
  missing: [],
  signal: new AbortController().signal,
  ...over,
})
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('reads once for all the letters of one opening, and anew for the next, for another session and another tenant', async () => {
  const once = onceAnOpening<number>()
  let reads = 0
  const read = async () => ++reads
  expect(await Promise.all([once(as(), 'o', read), once(as(), 'o', read)])).toEqual([1, 1])
  expect(await once(as(), 'o', read)).toBe(1)
  expect(await once(as(), 'o-2', read)).toBe(2)
  expect(await once(as({ session: 's2' as never }), 'o', read)).toBe(3)
  expect(await once(as({ tenant: T2 }), 'o', read)).toBe(4)
})

it('goes on reading for the next letter when the first is waited for no more', async () => {
  const once = onceAnOpening<string>()
  let done = (_text: string): void => {}
  const stopped = vi.fn()
  const read = vi.fn((signal: AbortSignal) => {
    signal.addEventListener('abort', stopped, { once: true })
    return new Promise<string>(resolve => (done = resolve))
  })
  const first = new AbortController()
  const asked = once(as({ signal: first.signal }), 'o', read)
  first.abort()
  expect(await asked).toBeNull()
  const next = once(as(), 'o', read)
  done('whole')
  expect(await next).toBe('whole')
  expect([read.mock.calls.length, stopped.mock.calls.length]).toEqual([1, 0])
})

it('keeps nothing that could not be read', async () => {
  const once = onceAnOpening<string>()
  expect(await once(as(), 'o', async () => null)).toBeNull()
  await expect(once(as(), 'o', () => Promise.reject(new Error('off')))).rejects.toThrow('off')
  expect(await once(as(), 'o', async () => 'there')).toBe('there')
})

it('lets go after a while, and of the oldest when there are many, and stops what is still read', async () => {
  const once = onceAnOpening<string>()
  const stopped: string[] = []
  const never = (name: string) => (signal: AbortSignal) => {
    signal.addEventListener('abort', () => stopped.push(name), { once: true })
    return new Promise<string>(() => {})
  }
  for (let at = 0; at < 17; at++) void once(as(), `o-${String(at)}`, never(String(at)))
  expect(stopped).toEqual(['0'])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(stopped).toHaveLength(17)
})
