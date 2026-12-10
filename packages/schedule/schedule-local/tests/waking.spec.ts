import { describe, expect, it } from 'vitest'
import type { ScheduleCommands } from '@omne-harness/schedule-contract'
import { waking } from '../src/waking.ts'

const COMMITTING = ['create', 'execute', 'subscribe', 'changeSubscription'] as const

function woken(answer: () => Promise<unknown>) {
  let wakes = 0
  const commands = Object.fromEntries(
    [...COMMITTING, 'queryOperation'].map(name => [name, answer]),
  ) as unknown as ScheduleCommands
  return { managed: waking(commands, () => void (wakes += 1)), wakes: () => wakes }
}

describe('management commands wake the dispatcher, which at rest starts no round by itself', () => {
  it.each(COMMITTING)('%s wakes it once the command committed', async name => {
    const w = woken(async () => ({ kind: 'committed' }))
    await w.managed[name]({} as never, {} as never)
    expect(w.wakes()).toBe(1)
  })

  it.each(COMMITTING)(
    '%s wakes it when the outcome is not known: the commit may have landed',
    async name => {
      const w = woken(async () => ({ kind: 'unknown' }))
      await w.managed[name]({} as never, {} as never)
      expect(w.wakes()).toBe(1)
    },
  )

  it.each(COMMITTING)('%s wakes it when the command throws, and the throw goes on', async name => {
    const lost = new Error('lost')
    const w = woken(async () => {
      throw lost
    })
    await expect(w.managed[name]({} as never, {} as never)).rejects.toBe(lost)
    expect(w.wakes()).toBe(1)
  })

  it('a read wakes nobody', async () => {
    const w = woken(async () => ({ kind: 'ok' }))
    await w.managed.queryOperation({} as never, {} as never)
    expect(w.wakes()).toBe(0)
  })
})
