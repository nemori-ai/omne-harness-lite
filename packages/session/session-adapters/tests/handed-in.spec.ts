import { expect, it, vi } from 'vitest'
import { untilHandedIn } from '@omne-harness/session-adapters'

type Work = Awaited<ReturnType<Parameters<typeof untilHandedIn>[0]['readWork']>>
const active = (pending: readonly string[], handed: readonly string[] = []) =>
  ({ ok: { run: { kind: 'active' }, pending, handed } }) as unknown as Work
const ENDED = { ok: { run: { kind: 'terminal' }, pending: ['in'], handed: [] } } as unknown as Work

function asked(...works: Work[]) {
  const pause = vi.fn(async () => undefined)
  const readWork = async () => (works.length > 1 ? works.shift()! : works[0]!)
  return { pause, answer: untilHandedIn({ readWork, pause }, 'in', new AbortController().signal) }
}

it('waits while the input is in the log and not with the running execution', async () => {
  const { answer, pause } = asked(active(['in']), active(['in', 'other']), active(['in'], ['in']))
  expect(await answer).toBe(true)
  expect(pause).toHaveBeenCalledTimes(2)
})

it('has nothing to wait for once the input was taken', async () => {
  const { answer, pause } = asked(active([]))
  expect(await answer).toBe(true)
  expect(pause).not.toHaveBeenCalled()
})

it.each([
  ['the run is over', ENDED],
  ['the session cannot be read', { failure: 'unavailable' } as Work],
])('is not handed in when %s', async (_why, work) => {
  expect(await asked(work).answer).toBe(false)
})

it('is given up when whoever asks is told to stop', async () => {
  const stopping = new AbortController()
  const readWork = async () => active(['in'])
  const pause = async () => stopping.abort()
  expect(await untilHandedIn({ readWork, pause }, 'in', stopping.signal)).toBe(false)
})
