import { afterEach, describe, expect, it, vi } from 'vitest'
import { turn } from './fixtures/control-fixture.ts'
import { failedAfterTaking, read } from './fixtures/failed-run.ts'
import type { InputId } from '@omne-harness/session-contract'
import type { Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

describe('S1 after a failed Run', () => {
  it('9. starts no new Run while the session waits for a person', async () => {
    const { h, starts } = await failedAfterTaking(open)
    for (let step = 0; step < 5; step++) await turn()
    const after = await read(h)
    expect(after.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'failed' } })
    expect(after.pending).toEqual(['input-1'])
    expect(after.awaitingPerson).toBe(true)
    expect(starts).toHaveLength(1)
  })

  it('10. a new input starts the next Run with the returned input and the new one as one batch', async () => {
    const { h, starts, handed } = await failedAfterTaking(open)
    for (let step = 0; step < 5; step++) await turn()
    handed.length = 0
    await h.accept('input-2')
    await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-1', 'input-2']))
    const after = await read(h)
    expect(after.run).toMatchObject({ kind: 'active', initial: ['input-1', 'input-2'] })
    expect(starts).toHaveLength(2)
    expect(handed).toEqual(['input-1', 'input-2'])
  })
})

describe('S1 after a failed Run of an unattended session', () => {
  it('11. closes the input with the failure, waits for nobody and starts no Run by itself', async () => {
    const { h, starts } = await failedAfterTaking(open, 'unattended')
    for (let step = 0; step < 5; step++) await turn()
    const after = await read(h)
    expect(after.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'failed' } })
    expect(after.pending).toEqual([])
    expect(after.awaitingPerson).toBeUndefined()
    expect(starts).toHaveLength(1)
    const run = after.run.kind === 'terminal' ? after.run.terminal.run : null
    const fate = await h
      .faces('intake')
      .work.readInputFate({ ...h.access(), input: 'input-1' as InputId })
    expect(fate).toMatchObject({ ok: { kind: 'answered', run, terminal: 'failed' } })
  })

  it('12. a new input starts the next Run with that input alone', async () => {
    const { h, starts, handed } = await failedAfterTaking(open, 'unattended')
    handed.length = 0
    await h.accept('input-2')
    await vi.waitFor(async () => expect((await read(h)).handed).toEqual(['input-2']))
    expect((await read(h)).run).toMatchObject({ kind: 'active', initial: ['input-2'] })
    expect(starts).toHaveLength(2)
    expect(handed).toEqual(['input-2'])
  })
})
