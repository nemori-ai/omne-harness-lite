import { describe, expect, it } from 'vitest'
import { operationId, succeeded } from '@omne-harness/session-contract/testing'
import { inBackground } from '../src/call-settlement.ts'
import { compactionReads } from '../src/model-view.ts'
import { requiredWorkEntries } from '../src/work-entry-state.ts'
import {
  backgrounded,
  bound,
  commitEntries,
  execution,
  observation,
  outcome,
  producer,
  type Scene,
} from './background-scene.ts'

/** The kinds of the entries a compaction of the session may not cover now. */
async function kept(c: Scene): Promise<readonly string[]> {
  const rows = c.s.port.controls.entriesOf(c.s.access.tenant, c.s.access.session)
  const read = compactionReads(rows, await c.s.read(), rows.at(-1)!.id)
  if (read === null) throw new Error('the context cannot be read')
  return read.open.map(ref => rows.find(row => String(row.id) === String(ref))?.kind ?? ref)
}
const place = (c: Scene) => commitEntries(c, observation(c, 'p', 0, [[backgrounded]]))
const stop = (c: Scene) =>
  c.s.commit({
    kind: 'stopCall',
    input: { ...c.s.base, operation: operationId('stop'), producer },
  })

it('a call is in the background when it is the one that went there, not when another is', () => {
  const snapshot = { backgroundCalls: [{ consumption: 'one' }] } as never
  expect(inBackground(snapshot, 'one' as never)).toBe(true)
  expect(inBackground(snapshot, 'two' as never)).toBe(false)
  expect(inBackground({} as never, 'one' as never)).toBe(false)
})

describe('a call in the background and the compaction of its session (SE-75)', () => {
  it('is kept while the Run waits for it, and lets the history go once its placeholder is recorded', async () => {
    const c = await bound()
    expect(await kept(c)).toContain('call.bound')
    succeeded(await place(c), 'placeholder')
    expect(await kept(c)).not.toContain('call.bound')
  })

  it('lets the history go while a stop of it is on its way', async () => {
    const c = await bound()
    succeeded(await place(c), 'placeholder')
    succeeded(await stop(c), 'stop')
    const snapshot = await c.s.read()
    expect(snapshot.controls.some(({ state }) => state !== 'reconciled')).toBe(true)
    expect(requiredWorkEntries(snapshot)).toEqual([])
    expect(await kept(c)).not.toContain('control.requested')
  })

  it('keeps a stop of a call the Run still waits for', async () => {
    const c = await bound()
    succeeded(await stop(c), 'stop')
    expect(await kept(c)).toContain('control.requested')
  })

  it('lets the history go after its outcome came in as an input', async () => {
    const c = await bound()
    succeeded(await place(c), 'placeholder')
    succeeded(await commitEntries(c, observation(c, 'r', 1, [[execution, outcome()]])), 'outcome')
    expect(await kept(c)).not.toContain('call.bound')
  })
})
